"""Phase 1 reentry validation: 60 km Mach 5.5 Ballistic vs. 3-Engine SRP Entry Burn suite."""

from __future__ import annotations

import math
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import pytest

from sim_core.application.simulation_runtime import SimulationRuntime
from sim_core.config import load_app_config
from sim_core.domain.enums import EventType
from sim_core.domain.value_objects import BoosterCommand
from sim_core.infrastructure.aero.atmosphere import UsStandardAtmosphere1976
from sim_core.infrastructure.mujoco.physics_engine import MuJoCoPhysicsEngine
from sim_core.infrastructure.native_physics import (
    BATCH_ACTION_STRIDE,
    ParallelBoosterEnvBatch,
    is_cpp_physics_available,
)
from sim_core.infrastructure.storage.parquet_store import ParquetEpisodeStore
from sim_core.infrastructure.vision.pad_detector import OpenCvPadDetector


@dataclass(frozen=True)
class ReentryRunMetrics:
    """Aggregate aerothermal, plasma blackout, and mass-depletion metrics for one drop."""

    peak_mach: float
    min_mach: float
    max_q_kpa: float
    peak_heat_flux_kwpm2: float
    peak_tps_temp_k: float
    peak_plasma_freq_ghz: float
    blackout_entered_alt_m: float | None
    blackout_cleared_mach: float | None
    blackout_cleared_alt_m: float | None
    propellant_burned_kg: float
    initial_com_z_m: float
    final_com_z_m: float
    max_aoa_retro_deg: float
    lower_strat_aoa_deg: float
    max_body_rate_radps: float
    emitted_events: frozenset[EventType]


def _run_reentry_episode(
    tmp_path: Path,
    enable_srp_entry_burn: bool,
    *,
    pitch_perturbation_deg: float = 0.0,
    wind_east_mps: float = 0.0,
    wind_north_mps: float = 0.0,
    wind_shear_scale: float = 0.0,
    turbulence_intensity: float = 0.0,
    seed: int | None = None,
    run_tag: str = "",
) -> ReentryRunMetrics:
    """Execute one headless 200 Hz MuJoCo reentry drop from `phase1_reentry_ballistic.yaml`."""
    cfg = load_app_config(mission_relpath="missions/phase1_reentry_ballistic.yaml")
    init = cfg.mission.reentry_initial_state
    assert init is not None, "phase1_reentry_ballistic.yaml must define reentry_initial_state"

    suffix = run_tag or ("srp" if enable_srp_entry_burn else "ballistic")
    run_dir = tmp_path / suffix
    run_dir.mkdir(parents=True, exist_ok=True)
    engine = MuJoCoPhysicsEngine(config=cfg, artifacts_dir=run_dir)
    if seed is not None:
        engine.reset(seed)
    detector = OpenCvPadDetector(
        fiducials_config=cfg.sensors.pad_fiducials,
        jpeg_quality=cfg.simulation.transport.jpeg_quality,
    )
    store = ParquetEpisodeStore(artifacts_dir=run_dir)
    runtime = SimulationRuntime(
        config=cfg,
        physics=engine,
        vision=detector,
        recorder=store,
        lazy_cameras=True,
        idle_sleep=False,
    )
    try:
        atm = UsStandardAtmosphere1976(cfg.atmosphere.isa)
        s0 = atm.sample(init.altitude_m)
        v0 = init.mach * s0.speed_of_sound_mps
        fpa_rad = math.radians(init.flight_path_angle_deg)
        vx0 = v0 * math.cos(fpa_rad)
        vz0 = v0 * math.sin(fpa_rad)
        # Align booster tail (-Z_B) opposite initial velocity vector (+ optional AoA perturbation)
        pitch_retro_rad = math.atan2(-vx0, -vz0) + math.radians(pitch_perturbation_deg)

        engine.set_environment(
            wind_east_mps,
            wind_north_mps,
            wind_shear_scale,
            turbulence_intensity,
            0.0,
            "LZ-1",
        )
        if enable_srp_entry_burn:
            engine.set_engine_config(init.entry_burn_engine_config, None)
        else:
            engine.set_engine_config(1, None)

        runtime.request_airborne_spawn(
            position_xyz=(0.0, 0.0, init.altitude_m),
            velocity_xyz=(vx0, 0.0, vz0),
            pitch_rad=pitch_retro_rad,
            legs_deployed=False,
            armed=enable_srp_entry_burn,
            propellant_kg=init.propellant_kg,
        )
        runtime.set_sas_mode("RETROGRADE")
        runtime.set_recording(True)
        first_snap = runtime.step_once_sync()
        initial_com_z = first_snap.propulsion.com_z_from_base_m

        peak_mach = first_snap.aerothermal.mach
        min_mach = first_snap.aerothermal.mach
        max_q_kpa = first_snap.aerothermal.dynamic_pressure_kpa
        peak_heat = first_snap.aerothermal.heat_flux_kwpm2
        peak_tps = first_snap.aerothermal.tps_temp_k
        peak_fp = first_snap.aerothermal.plasma_frequency_ghz
        max_aoa = first_snap.aerothermal.aoa_retro_deg
        lower_strat_aoa = first_snap.aerothermal.aoa_retro_deg
        max_body_rate = first_snap.booster.twist.angular.norm()
        prev_blackout = first_snap.aerothermal.plasma_blackout
        blackout_entered_alt: float | None = (
            first_snap.booster.pose.position.z if first_snap.aerothermal.plasma_blackout else None
        )
        blackout_cleared_mach: float | None = None
        blackout_cleared_alt: float | None = None

        burn_started_t: float | None = None
        last_snap = first_snap

        # Run up to 90 s (18,000 substeps at 200 Hz) until booster slows to subsonic below 3.5 km
        for _step_idx in range(1, 18_000):
            alt_now = last_snap.booster.pose.position.z

            if enable_srp_entry_burn:
                if burn_started_t is None and alt_now <= init.entry_burn_start_altitude_m:
                    burn_started_t = last_snap.sim_time_s
                if (
                    burn_started_t is not None
                    and (last_snap.sim_time_s - burn_started_t) <= init.entry_burn_duration_s
                ):
                    runtime.set_command(BoosterCommand(throttle_cmd=init.entry_burn_throttle))
                else:
                    runtime.set_command(BoosterCommand.zero())

            snap = runtime.step_once_sync()
            last_snap = snap
            aero = snap.aerothermal

            if aero.mach > peak_mach:
                peak_mach = aero.mach
            if aero.mach < min_mach:
                min_mach = aero.mach
            if aero.dynamic_pressure_kpa > max_q_kpa:
                max_q_kpa = aero.dynamic_pressure_kpa
            if aero.heat_flux_kwpm2 > peak_heat:
                peak_heat = aero.heat_flux_kwpm2
            if aero.tps_temp_k > peak_tps:
                peak_tps = aero.tps_temp_k
            if aero.plasma_frequency_ghz > peak_fp:
                peak_fp = aero.plasma_frequency_ghz
            if aero.aoa_retro_deg > max_aoa:
                max_aoa = aero.aoa_retro_deg
            if snap.booster.pose.position.z < 15_000.0:
                lower_strat_aoa = aero.aoa_retro_deg
            body_rate = snap.booster.twist.angular.norm()
            if body_rate > max_body_rate:
                max_body_rate = body_rate

            if aero.plasma_blackout and not prev_blackout and blackout_entered_alt is None:
                blackout_entered_alt = snap.booster.pose.position.z
            elif not aero.plasma_blackout and prev_blackout and blackout_cleared_mach is None:
                blackout_cleared_mach = aero.mach
                blackout_cleared_alt = snap.booster.pose.position.z
            prev_blackout = aero.plasma_blackout

            # Terminate atmospheric reentry evaluation cleanly above terrain (z <= 500 m)
            if snap.booster.pose.position.z <= 500.0 or (
                snap.booster.pose.position.z < 3_500.0 and aero.mach < 0.85
            ):
                break

        runtime.set_recording(False)
        runtime.step_once_sync()
        summary = runtime.get_last_saved_summary()
        assert summary is not None
        _, _, events = store.load_episode(summary.metadata.run_id, max_points=100)

        return ReentryRunMetrics(
            peak_mach=peak_mach,
            min_mach=min_mach,
            max_q_kpa=max_q_kpa,
            peak_heat_flux_kwpm2=peak_heat,
            peak_tps_temp_k=peak_tps,
            peak_plasma_freq_ghz=peak_fp,
            blackout_entered_alt_m=blackout_entered_alt,
            blackout_cleared_mach=blackout_cleared_mach,
            blackout_cleared_alt_m=blackout_cleared_alt,
            propellant_burned_kg=init.propellant_kg - last_snap.propulsion.propellant_mass_kg,
            initial_com_z_m=initial_com_z,
            final_com_z_m=last_snap.propulsion.com_z_from_base_m,
            max_aoa_retro_deg=max_aoa,
            lower_strat_aoa_deg=lower_strat_aoa,
            max_body_rate_radps=max_body_rate,
            emitted_events=frozenset(ev.event_type for ev in events),
        )
    finally:
        engine.close()


@pytest.mark.parametrize(
    ("seed", "wind_e", "wind_n", "shear", "turb", "label"),
    [
        (101, 0.0, 0.0, 0.0, 0.0, "calm"),
        (202, 14.0, -7.0, 1.0, 0.35, "jetstream_east"),
        (303, -12.0, 9.0, 1.2, 0.45, "headwind_gusts"),
    ],
)
def test_phase1_60km_mach55_ballistic_vs_srp_multi_seed_wind_validation(
    tmp_path: Path,
    seed: int,
    wind_e: float,
    wind_n: float,
    shear: float,
    turb: float,
    label: str,
) -> None:
    """Validate 60 km Mach 5.5 Ballistic vs. SRP invariants across multiple seeds and winds."""
    ballistic = _run_reentry_episode(
        tmp_path,
        enable_srp_entry_burn=False,
        wind_east_mps=wind_e,
        wind_north_mps=wind_n,
        wind_shear_scale=shear,
        turbulence_intensity=turb,
        seed=seed,
        run_tag=f"ballistic_{label}",
    )
    srp = _run_reentry_episode(
        tmp_path,
        enable_srp_entry_burn=True,
        wind_east_mps=wind_e,
        wind_north_mps=wind_n,
        wind_shear_scale=shear,
        turbulence_intensity=turb,
        seed=seed,
        run_tag=f"srp_{label}",
    )

    # 1. Multi-regime transition & bounded attitude across all seeds/winds (zero TIP_OVER)
    assert ballistic.peak_mach >= 5.3
    assert ballistic.min_mach < 1.5
    assert srp.peak_mach >= 5.3
    assert srp.min_mach < 1.0
    assert EventType.TIP_OVER not in ballistic.emitted_events
    assert EventType.TIP_OVER not in srp.emitted_events
    assert ballistic.max_aoa_retro_deg < 12.0
    assert srp.max_aoa_retro_deg < 12.0
    assert ballistic.max_body_rate_radps < 1.5
    assert srp.max_body_rate_radps < 1.5

    # 2. Ballistic plasma sheath blackout window & audit events
    assert ballistic.peak_plasma_freq_ghz > 2.5
    assert ballistic.blackout_entered_alt_m is not None
    assert 20_000.0 <= ballistic.blackout_entered_alt_m <= 60_500.0
    assert ballistic.blackout_cleared_mach is not None
    assert ballistic.blackout_cleared_mach < 4.0
    assert EventType.PLASMA_BLACKOUT_ENTERED in ballistic.emitted_events
    assert EventType.PLASMA_BLACKOUT_CLEARED in ballistic.emitted_events
    assert EventType.MAX_Q_REACHED in ballistic.emitted_events

    # 3. Physical SRP protection invariants (robust reduction bounds across all wind profiles)
    assert srp.propellant_burned_kg > 4_500.0
    assert srp.final_com_z_m < srp.initial_com_z_m - 0.35
    assert srp.max_q_kpa < ballistic.max_q_kpa * 0.65
    assert srp.peak_heat_flux_kwpm2 < ballistic.peak_heat_flux_kwpm2 * 0.55
    assert srp.peak_tps_temp_k < ballistic.peak_tps_temp_k - 25.0


@pytest.mark.skipif(not is_cpp_physics_available(), reason="C++20 library (ABI v2) not built")
def test_phase1_cpp_monte_carlo_reentry_envelope() -> None:
    """Run 64 parallel C++20 boosters (32 ballistic vs 32 SRP) and verify statistical separation."""
    cfg = load_app_config(mission_relpath="missions/phase1_reentry_ballistic.yaml")
    init = cfg.mission.reentry_initial_state
    assert init is not None

    atm = UsStandardAtmosphere1976(cfg.atmosphere.isa)
    v0 = init.mach * atm.sample(init.altitude_m).speed_of_sound_mps
    fpa_rad = math.radians(init.flight_path_angle_deg)
    vx0 = v0 * math.cos(fpa_rad)
    vz0 = v0 * math.sin(fpa_rad)

    n_per_group = 32
    n_total = n_per_group * 2
    batch = ParallelBoosterEnvBatch(
        cfg,
        num_envs=n_total,
        wind_east_mps=10.0,
        wind_north_mps=-5.0,
        wind_shear_scale=1.0,
        turbulence_intensity=0.35,
    )
    batch.max_thrust_n = cfg.booster.propulsion.max_thrust_sl_n * init.entry_burn_engine_config
    batch.reset_all(
        altitude_m=init.altitude_m,
        offset_east_m=0.0,
        vx_mps=vx0,
        vz_mps=vz0,
        propellant_kg=init.propellant_kg,
        spread_m=300.0,
        seed=404,
    )
    # Orient all 64 boosters tail-first retrograde with slight randomized pitch spread (+/- 2 deg)
    rng = np.random.default_rng(404)
    pitch_base = math.atan2(-vx0, -vz0)
    pitches = pitch_base + np.deg2rad(rng.uniform(-2.0, 2.0, size=n_total))
    batch.states[:, 6] = np.cos(0.5 * pitches)
    batch.states[:, 7] = 0.0
    batch.states[:, 8] = np.sin(0.5 * pitches)
    batch.states[:, 9] = 0.0

    peak_q = np.zeros(n_total, dtype=np.float64)
    peak_heat = np.zeros(n_total, dtype=np.float64)
    actions = np.zeros((n_total, BATCH_ACTION_STRIDE), dtype=np.float64)

    # Simulate 36 seconds (1800 batched steps * 4 * 0.005s = 36 s) across all 64 boosters
    for _ in range(1800):
        alts = batch.states[:, 2]
        # Second half (indices 32..63) fires 3-engine SRP Entry Burn between 52 km and 32 km
        srp_mask = (np.arange(n_total) >= n_per_group) & (alts <= 52_000.0) & (alts >= 32_000.0)
        actions[:, 0] = np.where(srp_mask, init.entry_burn_throttle, 0.0)
        states, obs = batch.step(actions, dt=0.005, substeps=4)
        peak_q = np.maximum(peak_q, obs[:, 1])
        peak_heat = np.maximum(peak_heat, obs[:, 2])
        assert np.all(np.isfinite(states))
        assert np.all(np.isfinite(obs))

    bal_q = peak_q[:n_per_group]
    srp_q = peak_q[n_per_group:]
    bal_h = peak_heat[:n_per_group]
    srp_h = peak_heat[n_per_group:]

    # Complete statistical separation: 95th percentile of SRP < 5th percentile of Ballistic!
    assert float(np.percentile(srp_q, 95)) < float(np.percentile(bal_q, 5)) * 0.75
    assert float(np.percentile(srp_h, 95)) < float(np.percentile(bal_h, 5)) * 0.65


def test_reentry_attitude_stability_under_perturbation_and_wind(tmp_path: Path) -> None:
    """Verify engine-off grid-fin + RCS + CP-CoM stabilization bounds AoA under 10 deg offset."""
    perturbed = _run_reentry_episode(
        tmp_path,
        enable_srp_entry_burn=False,
        pitch_perturbation_deg=10.0,
        wind_east_mps=12.0,
        wind_north_mps=-6.0,
        wind_shear_scale=1.0,
        turbulence_intensity=0.35,
        seed=202,
        run_tag="perturbed_wind",
    )
    assert EventType.TIP_OVER not in perturbed.emitted_events
    assert perturbed.max_aoa_retro_deg < 15.0
    assert perturbed.lower_strat_aoa_deg < 5.0
    assert perturbed.max_body_rate_radps < 1.5
