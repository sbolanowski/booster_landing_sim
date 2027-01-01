"""Unit & MuJoCo tests for pressure-dependent propulsion, dynamic CoM/inertia, and FLAMEOUT."""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import pytest

from sim_core.config import load_app_config
from sim_core.domain.value_objects import BoosterCommand
from sim_core.infrastructure.aero.atmosphere import UsStandardAtmosphere1976
from sim_core.infrastructure.aero.propulsion import RocketPropulsionModel
from sim_core.infrastructure.mujoco.physics_engine import MuJoCoPhysicsEngine


def test_ambient_pressure_interpolates_thrust_and_isp() -> None:
    """Thrust and Isp must interpolate smoothly from sea-level to vacuum with P_a(h)."""
    cfg = load_app_config()
    atm = UsStandardAtmosphere1976(cfg.atmosphere.isa)
    model = RocketPropulsionModel(cfg.booster, cfg.atmosphere.isa.sea_level_pressure_pa)

    sl_ratio, sl_t, sl_cluster, sl_isp = model.ambient_performance(atm.sample(0.0).pressure_pa, 1)
    assert sl_ratio == pytest.approx(1.0, rel=1e-6)
    assert sl_t == pytest.approx(cfg.booster.propulsion.max_thrust_sl_n, rel=1e-6)
    assert sl_cluster == pytest.approx(sl_t, rel=1e-6)
    assert sl_isp == pytest.approx(cfg.booster.propulsion.isp_sl_s, rel=1e-6)

    mid_p = atm.sample(10_000.0).pressure_pa
    _, mid_t, mid_t3, mid_isp = model.ambient_performance(mid_p, 3)
    assert cfg.booster.propulsion.max_thrust_sl_n < mid_t < cfg.booster.propulsion.max_thrust_vac_n
    assert cfg.booster.propulsion.isp_sl_s < mid_isp < cfg.booster.propulsion.isp_vac_s
    assert mid_t3 == pytest.approx(3.0 * mid_t, rel=1e-6)

    vac_ratio, vac_t, _, vac_isp = model.ambient_performance(0.0, 1)
    assert vac_ratio == pytest.approx(0.0, abs=1e-9)
    assert vac_t == pytest.approx(cfg.booster.propulsion.max_thrust_vac_n, rel=1e-6)
    assert vac_isp == pytest.approx(cfg.booster.propulsion.isp_vac_s, rel=1e-6)


def test_merlin_deep_throttle_floor_and_flameout() -> None:
    """Enforce u_th in {0} U [0.40, 1.0] when hover assist is disabled, and zero on flameout."""
    cfg = load_app_config()
    model = RocketPropulsionModel(cfg.booster, cfg.atmosphere.isa.sea_level_pressure_pa)

    assert model.apply_throttle_floor(0.0, enforce_floor=True) == 0.0
    assert model.apply_throttle_floor(0.15, enforce_floor=True) == pytest.approx(0.40, abs=1e-6)
    assert model.apply_throttle_floor(0.72, enforce_floor=True) == pytest.approx(0.72, abs=1e-6)
    assert model.apply_throttle_floor(1.50, enforce_floor=True) == pytest.approx(1.00, abs=1e-6)
    # Testbench hover assist allows sub-40% throttle for low-altitude testbench operations
    assert model.apply_throttle_floor(0.15, enforce_floor=False) == pytest.approx(0.15, abs=1e-6)

    empty = model.evaluate_command(
        requested_throttle=1.0,
        ambient_pressure_pa=0.0,
        healthy_engines=1,
        propellant_kg=0.0,
        enforce_throttle_floor=True,
    )
    assert empty.flameout is True
    assert empty.target_thrust_n == 0.0
    assert empty.effective_throttle == 0.0


def test_dynamic_com_and_inertia_scale_linearly_wet_to_dry() -> None:
    """Verify axial CoM shifts downward and principal inertias shrink as propellant drains."""
    cfg = load_app_config()
    model = RocketPropulsionModel(cfg.booster, cfg.atmosphere.isa.sea_level_pressure_pa)

    wet = model.compute_mass_properties(cfg.booster.mass.max_reentry_propellant_kg)
    dry = model.compute_mass_properties(0.0)
    half = model.compute_mass_properties(0.5 * cfg.booster.mass.max_reentry_propellant_kg)

    assert wet.total_mass_kg == pytest.approx(40_700.0, rel=1e-6)
    assert dry.total_mass_kg == pytest.approx(22_200.0, rel=1e-6)
    assert wet.com_z_from_base_m == pytest.approx(cfg.booster.geometry.com_z_wet_from_base_m)
    assert wet.com_z_shift_from_wet_m == pytest.approx(0.0, abs=1e-9)
    assert dry.com_z_from_base_m == pytest.approx(cfg.booster.geometry.com_z_dry_from_base_m)
    assert dry.com_z_shift_from_wet_m == pytest.approx(-1.8, rel=1e-4)
    assert dry.ixx_iyy_kgm2 < half.ixx_iyy_kgm2 < wet.ixx_iyy_kgm2
    assert dry.izz_kgm2 < half.izz_kgm2 < wet.izz_kgm2


def test_mujoco_vacuum_burn_matches_tsiolkovsky_and_triggers_flameout(tmp_path: Path) -> None:
    """Verify vacuum burn delta-v matches Tsiolkovsky within <1.5% and cuts thrust on FLAMEOUT."""
    base_cfg = load_app_config()
    # Disable hover assist to also exercise real Merlin throttle floor enforcement
    strict_cfg = replace(
        base_cfg,
        mission=replace(base_cfg.mission, testbench_hover_assist=False),
    )
    engine = MuJoCoPhysicsEngine(config=strict_cfg, artifacts_dir=tmp_path)
    try:
        # Spawn at 140 km vacuum with 4,000 kg propellant and vertical upright orientation
        prop_init_kg = 4_000.0
        engine.set_initial_flight_state(
            position_xyz=(0.0, 0.0, 140_000.0),
            velocity_xyz=(0.0, 0.0, 0.0),
            pitch_rad=0.0,
            legs_deployed=False,
            propellant_kg=prop_init_kg,
            grid_fins_deployed=False,
        )
        engine.set_environment(0.0, 0.0, 0.0, 0.0, 0.0, "LZ-1")
        dt = strict_cfg.simulation.timing.physics_dt_s
        atm = UsStandardAtmosphere1976(strict_cfg.atmosphere.isa)
        prop_model = RocketPropulsionModel(
            strict_cfg.booster, strict_cfg.atmosphere.isa.sea_level_pressure_pa
        )

        # Request 15% throttle -> must snap up to 40% Merlin minimum floor when hover assist is off
        low_cmd = BoosterCommand(
            vx_mps=0.0, vy_mps=0.0, vz_mps=0.0, yaw_rate_radps=0.0, throttle_cmd=0.15
        )
        for _ in range(40):
            engine.step(low_cmd, propulsion_disabled=False)
        prop_after_floor = engine.read_propulsion()
        assert prop_after_floor.throttle >= 0.38

        # Now reset cleanly to 140 km and burn 3,000 kg at 100% throttle to full FLAMEOUT
        burn_prop_kg = 3_000.0
        engine.set_initial_flight_state(
            position_xyz=(0.0, 0.0, 140_000.0),
            velocity_xyz=(0.0, 0.0, 0.0),
            pitch_rad=0.0,
            legs_deployed=False,
            propellant_kg=burn_prop_kg,
            grid_fins_deployed=False,
        )
        full_cmd = BoosterCommand(
            vx_mps=0.0, vy_mps=0.0, vz_mps=0.0, yaw_rate_radps=0.0, throttle_cmd=1.0
        )
        gravity_dv = 0.0
        flameout_step = -1
        for step_idx in range(3000):  # up to 15 s (3000 kg burns in ~10.0 s at 914 kN vac)
            st = engine.step(full_cmd, propulsion_disabled=False)
            gravity_dv += atm.gravity_mps2(st.pose.position.z) * dt
            prop = engine.read_propulsion()
            if prop.propellant_mass_kg <= 0.0:
                flameout_step = step_idx
                break

        assert flameout_step > 0, "Expected booster to reach FLAMEOUT within 15 seconds"
        final_state = engine.read_booster_state()
        final_prop = engine.read_propulsion()
        assert final_prop.propellant_mass_kg == 0.0
        assert final_prop.com_z_from_base_m == pytest.approx(
            strict_cfg.booster.geometry.com_z_dry_from_base_m, abs=1e-2
        )

        # Next step after FLAMEOUT must yield zero thrust and zero throttle
        engine.step(full_cmd, propulsion_disabled=False)
        post_flameout_prop = engine.read_propulsion()
        assert post_flameout_prop.thrust_kn == 0.0
        assert post_flameout_prop.throttle == 0.0

        # Measured propulsive delta-v = vz_final + integral(g(h) dt)
        measured_dv = final_state.twist.linear.z + gravity_dv
        m0 = strict_cfg.booster.mass.dry_mass_kg + burn_prop_kg
        m1 = strict_cfg.booster.mass.dry_mass_kg
        expected_dv = prop_model.tsiolkovsky_delta_v_mps(
            m0, m1, strict_cfg.booster.propulsion.isp_vac_s
        )
        assert measured_dv == pytest.approx(expected_dv, rel=0.015)
    finally:
        engine.close()


def test_mujoco_dynamic_com_and_inertia_update_in_body_model(tmp_path: Path) -> None:
    """Confirm MuJoCo body_mass, body_ipos, and body_inertia update dynamically as fuel drains."""
    cfg = load_app_config()
    engine = MuJoCoPhysicsEngine(config=cfg, artifacts_dir=tmp_path)
    try:
        engine.set_initial_flight_state(
            position_xyz=(0.0, 0.0, 50_000.0),
            velocity_xyz=(0.0, 0.0, 0.0),
            pitch_rad=0.0,
            legs_deployed=False,
            propellant_kg=18_500.0,
            grid_fins_deployed=False,
        )
        wet_ipos_z = float(engine._model.body_ipos[engine._booster_body_id, 2])
        wet_ixx = float(engine._model.body_inertia[engine._booster_body_id, 0])
        assert wet_ipos_z == pytest.approx(0.0, abs=1e-6)
        assert wet_ixx == pytest.approx(cfg.booster.mass.wet_inertia_ixx_iyy_kgm2, rel=1e-6)

        engine.set_initial_flight_state(
            position_xyz=(0.0, 0.0, 50_000.0),
            velocity_xyz=(0.0, 0.0, 0.0),
            pitch_rad=0.0,
            legs_deployed=False,
            propellant_kg=0.0,
            grid_fins_deployed=False,
        )
        dry_ipos_z = float(engine._model.body_ipos[engine._booster_body_id, 2])
        dry_ixx = float(engine._model.body_inertia[engine._booster_body_id, 0])
        assert dry_ipos_z == pytest.approx(-1.8, rel=1e-4)
        assert dry_ixx == pytest.approx(cfg.booster.mass.dry_inertia_ixx_iyy_kgm2, rel=1e-6)
    finally:
        engine.close()
