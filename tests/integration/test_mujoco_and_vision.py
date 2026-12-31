"""Integration tests for 6-DoF MuJoCo Falcon booster, TVC, legs, dual cameras, and LZ-1 vision."""

from __future__ import annotations

from pathlib import Path

import pytest

from sim_core.config import load_app_config
from sim_core.domain import BoosterCommand, CameraId, LegDeploymentState
from sim_core.infrastructure.mujoco import MuJoCoPhysicsEngine
from sim_core.infrastructure.vision import OpenCvPadDetector


def test_booster_stands_on_four_legs_climbs_with_tvc_and_locks_multiscale_lz1_pad(
    tmp_path: Path,
) -> None:
    """Falcon booster stands on 4 legs on LZ-1, locks micro/macro fiducials, and burns fuel."""
    config = load_app_config()
    engine = MuJoCoPhysicsEngine(config=config, artifacts_dir=tmp_path)
    detector = OpenCvPadDetector(
        fiducials_config=config.sensors.pad_fiducials,
        jpeg_quality=config.simulation.transport.jpeg_quality,
    )
    dt = config.simulation.timing.physics_dt_s

    try:
        # Settle briefly on LZ-1 with propulsion off: all 4 deployed legs must support the booster
        for _ in range(round(0.4 / dt)):
            engine.step(BoosterCommand.zero(), propulsion_disabled=True)

        standing_state = engine.read_booster_state()
        standing_surfaces = engine.read_control_surfaces()
        initial_prop = engine.read_propulsion()
        assert standing_surfaces.legs_state is LegDeploymentState.LOCKED
        assert sum(standing_surfaces.leg_contacts) == 4
        assert standing_state.agl_m < 0.35

        # At standing height (~4 m belly_cam height), micro bullseye markers (IDs 4-7) are locked!
        belly_low_rgb, bw, bh = engine.render_camera_rgb(CameraId.BELLY)
        low_dets, low_jpeg = detector.detect_and_encode_jpeg(belly_low_rgb, bw, bh)
        assert len(low_jpeg) > 1000
        low_tiers = {d.tier for d in low_dets}
        assert "MICRO" in low_tiers, f"Expected MICRO fiducials on pad deck, got {low_dets}"

        # Interstage camera renders booster fuselage, grid fins, and LZ-1 cleanly
        inter_rgb, iw, ih = engine.render_camera_rgb(CameraId.INTERSTAGE)
        inter_jpeg = detector.encode_jpeg(inter_rgb, iw, ih)
        assert len(inter_jpeg) > 1000

        # Ignite Merlin engine at 70% direct throttle and climb ~32 m above LZ-1
        for _ in range(round(3.2 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.70), propulsion_disabled=False)
        for _ in range(round(0.8 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.48), propulsion_disabled=False)

        airborne_state = engine.read_booster_state()
        after_prop = engine.read_propulsion()
        assert airborne_state.agl_m > 22.0
        assert after_prop.propellant_mass_kg < initial_prop.propellant_mass_kg - 80.0
        assert after_prop.thrust_kn > 250.0

        belly_high_rgb, bw2, bh2 = engine.render_camera_rgb(CameraId.BELLY)
        high_dets, _ = detector.detect_and_encode_jpeg(belly_high_rgb, bw2, bh2)
        high_ids = {d.marker_id for d in high_dets}
        expected_macro = set(config.sensors.pad_fiducials.macro_marker_ids)
        assert expected_macro.issubset(high_ids), (
            f"Expected all 4 MACRO LZ-1 markers {expected_macro} at "
            f"AGL={airborne_state.agl_m:.1f}m, detected {high_ids}"
        )
    finally:
        engine.close()


def test_booster_leg_stowing_and_redeployment_servo(tmp_path: Path) -> None:
    """Commanding legs STOWED folds them upward and re-deploying locks them back down."""
    config = load_app_config()
    engine = MuJoCoPhysicsEngine(config=config, artifacts_dir=tmp_path)
    dt = config.simulation.timing.physics_dt_s

    try:
        # Climb clear of LZ-1 before folding legs upward
        for _ in range(round(2.4 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.58), propulsion_disabled=False)

        engine.set_legs_deployed(False)
        for _ in range(round(1.0 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.42), propulsion_disabled=False)
        mid = engine.read_control_surfaces()
        assert mid.legs_state is LegDeploymentState.DEPLOYING
        assert 0.1 < mid.legs_deploy_progress < 0.9

        for _ in range(round(1.4 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.42), propulsion_disabled=False)
        stowed = engine.read_control_surfaces()
        assert stowed.legs_state is LegDeploymentState.STOWED
        assert stowed.legs_deploy_progress == pytest.approx(0.0)

        # Re-deploy legs back to LOCKED
        engine.set_legs_deployed(True)
        for _ in range(round(2.2 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.42), propulsion_disabled=False)
        locked = engine.read_control_surfaces()
        assert locked.legs_state is LegDeploymentState.LOCKED
        assert locked.legs_deploy_progress == pytest.approx(1.0)
    finally:
        engine.close()


def test_booster_tvc_gimbal_tilts_and_translates_horizontally(tmp_path: Path) -> None:
    """Horizontal divert command with active throttle deflects TVC and translates booster."""
    config = load_app_config()
    engine = MuJoCoPhysicsEngine(config=config, artifacts_dir=tmp_path)
    dt = config.simulation.timing.physics_dt_s

    try:
        for _ in range(round(2.2 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.58), propulsion_disabled=False)

        peak_tvc_deg = 0.0
        for _ in range(round(2.0 / dt)):
            engine.step(BoosterCommand(vx_mps=8.0, throttle_cmd=0.45), propulsion_disabled=False)
            prop = engine.read_propulsion()
            peak_tvc_deg = max(peak_tvc_deg, abs(prop.tvc_pitch_deg))

        translated = engine.read_booster_state()
        assert peak_tvc_deg > 0.25
        assert translated.pose.position.x > 2.0
    finally:
        engine.close()


def test_booster_freefalls_under_gravity_with_zero_flame_when_throttle_zero(
    tmp_path: Path,
) -> None:
    """Releasing throttle in mid-air cuts engine to 0 kN, stops fuel burn, and falls at ~1g."""
    config = load_app_config()
    engine = MuJoCoPhysicsEngine(config=config, artifacts_dir=tmp_path)
    dt = config.simulation.timing.physics_dt_s

    try:
        # Burn upward to build altitude and upward velocity
        for _ in range(round(3.2 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.75), propulsion_disabled=False)

        # Cut throttle completely (Space released / 0% throttle) while armed
        for _ in range(round(0.2 / dt)):
            engine.step(BoosterCommand.zero(), propulsion_disabled=False)

        vz_start = engine.read_booster_state().twist.linear.z
        prop_start = engine.read_propulsion()
        assert prop_start.throttle == pytest.approx(0.0)
        assert prop_start.thrust_kn == pytest.approx(0.0)

        # Coast for 1.5 s under pure gravity (no engine burn)
        for _ in range(round(1.5 / dt)):
            engine.step(BoosterCommand.zero(), propulsion_disabled=False)

        vz_end = engine.read_booster_state().twist.linear.z
        prop_end = engine.read_propulsion()
        assert prop_end.throttle == pytest.approx(0.0)
        assert prop_end.thrust_kn == pytest.approx(0.0)
        assert prop_end.propellant_mass_kg == pytest.approx(prop_start.propellant_mass_kg)
        # Delta-vz over 1.5s under real ~9.81 m/s^2 gravity must be strongly negative (> 12 m/s)
        assert (vz_start - vz_end) > 12.0, (
            f"Expected real ~1g freefall drop (>12 m/s in 1.5s), got dvz={vz_start - vz_end:.2f}"
        )
    finally:
        engine.close()


def test_booster_fts_cuts_thrust_immediately(tmp_path: Path) -> None:
    """FTS propulsion disablement immediately zeros throttle/thrust and initiates free-fall."""
    config = load_app_config()
    engine = MuJoCoPhysicsEngine(config=config, artifacts_dir=tmp_path)
    dt = config.simulation.timing.physics_dt_s

    try:
        for _ in range(round(2.4 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.65), propulsion_disabled=False)
        peak_z = engine.read_booster_state().pose.position.z

        min_vz = 0.0
        for _ in range(round(3.4 / dt)):
            engine.step(BoosterCommand(throttle_cmd=0.65), propulsion_disabled=True)
            min_vz = min(min_vz, engine.read_booster_state().twist.linear.z)

        prop = engine.read_propulsion()
        after_state = engine.read_booster_state()
        assert prop.throttle == pytest.approx(0.0)
        assert prop.thrust_kn == pytest.approx(0.0)
        assert min_vz < -8.0
        assert after_state.pose.position.z < peak_z
    finally:
        engine.close()
