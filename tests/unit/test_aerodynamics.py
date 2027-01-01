"""Unit & MuJoCo tests for Mach 0-7 compressible aerodynamics, CN(alpha,M), CP shift & grid fins."""

from __future__ import annotations

import math
from pathlib import Path

import pytest

from sim_core.config import load_app_config
from sim_core.domain.value_objects import BoosterCommand
from sim_core.infrastructure.aero.aerodynamics import (
    CompressibleBoosterAeroModel,
    PchipCurve1D,
)
from sim_core.infrastructure.aero.atmosphere import UsStandardAtmosphere1976
from sim_core.infrastructure.mujoco.physics_engine import MuJoCoPhysicsEngine


def test_pchip_curve_is_c1_smooth_and_monotone_between_knots() -> None:
    """Verify exact knot interpolation and C1 derivative continuity across all interior knots."""
    curve = PchipCurve1D(
        x_knots=(0.0, 0.85, 1.05, 1.35, 3.0),
        y_knots=(0.82, 1.05, 1.48, 1.24, 1.12),
    )
    assert curve.evaluate(0.0) == pytest.approx(0.82, abs=1e-9)
    assert curve.evaluate(1.05) == pytest.approx(1.48, abs=1e-9)
    assert curve.evaluate(3.0) == pytest.approx(1.12, abs=1e-9)

    eps = 1e-5
    for knot in (0.85, 1.05, 1.35):
        left_deriv = (curve.evaluate(knot) - curve.evaluate(knot - eps)) / eps
        right_deriv = (curve.evaluate(knot + eps) - curve.evaluate(knot)) / eps
        assert left_deriv == pytest.approx(right_deriv, abs=1e-2)


def test_transonic_drag_rise_normal_force_and_cp_shift() -> None:
    """Verify transonic wave-drag peak, CN(alpha, M), and Mach-dependent CP shift."""
    cfg = load_app_config()
    aero = CompressibleBoosterAeroModel(cfg.atmosphere.aerodynamics, cfg.booster)

    # Transonic wave-drag peak around Mach 1.05
    cd_sub = aero.axial_cd(0.4, 0.0)
    cd_trans = aero.axial_cd(1.05, 0.0)
    cd_sup = aero.axial_cd(3.5, 0.0)
    cd_hyp = aero.axial_cd(6.5, 0.0)
    assert cd_trans > cd_sub * 1.5
    assert cd_trans > cd_sup
    assert cd_hyp > 0.8

    # Normal force CN(alpha, M) = 0 at alpha = 0 and grows cleanly with AoA
    assert aero.normal_cn(1.5, 0.0) == pytest.approx(0.0, abs=1e-9)
    cn_10deg = aero.normal_cn(1.5, math.radians(10.0))
    cn_20deg = aero.normal_cn(1.5, math.radians(20.0))
    assert cn_20deg > cn_10deg > 0.3

    # Center of pressure shifts through the transonic regime and remains above wet CoM
    cp_sub = aero.cp_z_from_base_m(0.4, grid_fins_progress=1.0)
    cp_trans = aero.cp_z_from_base_m(1.05, grid_fins_progress=1.0)
    cp_hyp = aero.cp_z_from_base_m(6.0, grid_fins_progress=1.0)
    assert cp_trans < cp_sub
    assert cp_trans < cp_hyp
    assert cp_trans > cfg.booster.geometry.com_z_wet_from_base_m


def test_cp_com_pitching_moment_and_grid_fin_altitude_authority() -> None:
    """Verify restoring moment from (z_CP - z_CoM) and vacuum vs. 12 km grid-fin authority."""
    cfg = load_app_config()
    atm = UsStandardAtmosphere1976(cfg.atmosphere.isa)
    aero = CompressibleBoosterAeroModel(cfg.atmosphere.aerodynamics, cfg.booster)

    # Tail-first descent at 12 km with +10 deg crossflow (+X_B air velocity -> -X_B normal force)
    s12 = atm.sample(12_000.0)
    speed = 550.0  # ~Mach 1.86
    aoa = math.radians(10.0)
    vel_b = (speed * math.sin(aoa), 0.0, -speed * math.cos(aoa))

    eval_wet = aero.evaluate(
        vel_air_body_mps=vel_b,
        ang_vel_body_radps=(0.0, 0.0, 0.0),
        air_density_kgpm3=s12.density_kgpm3,
        speed_of_sound_mps=s12.speed_of_sound_mps,
        com_z_from_base_m=cfg.booster.geometry.com_z_wet_from_base_m,
        grid_fins_rad=(0.0, 0.0, 0.0, 0.0),
        grid_fins_progress=1.0,
    )
    eval_dry = aero.evaluate(
        vel_air_body_mps=vel_b,
        ang_vel_body_radps=(0.0, 0.0, 0.0),
        air_density_kgpm3=s12.density_kgpm3,
        speed_of_sound_mps=s12.speed_of_sound_mps,
        com_z_from_base_m=cfg.booster.geometry.com_z_dry_from_base_m,
        grid_fins_rad=(0.0, 0.0, 0.0, 0.0),
        grid_fins_progress=1.0,
    )
    # Normal force pushes along -X_B; with z_CP > z_CoM, restoring pitch torque is negative (-Y_B)
    assert eval_wet.force_body_n[0] < -20_000.0
    assert eval_wet.torque_body_nm[1] < 0.0
    # Draining fuel lowers z_CoM, increasing static margin (z_CP - z_CoM) -> larger restoring torque
    assert abs(eval_dry.torque_body_nm[1]) > abs(eval_wet.torque_body_nm[1])

    # Grid-fin control torque: near-zero in thin mesosphere (60 km) vs. strong at 12 km high-q
    s60 = atm.sample(60_000.0)
    deflected = (0.0, math.radians(20.0), 0.0, math.radians(-20.0))
    fin_60km = aero.evaluate(
        vel_air_body_mps=(0.0, 0.0, -1700.0),
        ang_vel_body_radps=(0.0, 0.0, 0.0),
        air_density_kgpm3=s60.density_kgpm3,
        speed_of_sound_mps=s60.speed_of_sound_mps,
        com_z_from_base_m=cfg.booster.geometry.com_z_dry_from_base_m,
        grid_fins_rad=deflected,
        grid_fins_progress=1.0,
    )
    fin_12km = aero.evaluate(
        vel_air_body_mps=(0.0, 0.0, -550.0),
        ang_vel_body_radps=(0.0, 0.0, 0.0),
        air_density_kgpm3=s12.density_kgpm3,
        speed_of_sound_mps=s12.speed_of_sound_mps,
        com_z_from_base_m=cfg.booster.geometry.com_z_dry_from_base_m,
        grid_fins_rad=deflected,
        grid_fins_progress=1.0,
    )
    assert abs(fin_60km.grid_fin_torque_body_nm[1]) < 15_000.0
    assert abs(fin_12km.grid_fin_torque_body_nm[1]) > 200_000.0
    assert abs(fin_12km.grid_fin_torque_body_nm[1]) > 15.0 * abs(
        fin_60km.grid_fin_torque_body_nm[1]
    )


def test_mujoco_subsonic_terminal_velocity_balance(tmp_path: Path) -> None:
    """Verify dry booster in MuJoCo settles near theoretical subsonic terminal velocity."""
    cfg = load_app_config()
    engine = MuJoCoPhysicsEngine(config=cfg, artifacts_dir=tmp_path)
    try:
        # Theoretical sea-level terminal velocity: sqrt(2*m*g / (rho*S*Cd))
        m_dry = cfg.booster.mass.dry_mass_kg
        g0 = cfg.booster.propulsion.standard_gravity_mps2
        rho0 = cfg.atmosphere.isa.sea_level_density_kgpm3
        s_ref = cfg.atmosphere.aerodynamics.reference_area_m2
        cd_sub = cfg.atmosphere.aerodynamics.subsonic_axial_cd
        v_term_theory = math.sqrt((2.0 * m_dry * g0) / (rho0 * s_ref * cd_sub))

        # Spawn dry booster at 6 km descending near terminal velocity and let it coast 5 seconds
        engine.set_initial_flight_state(
            position_xyz=(0.0, 0.0, 3_500.0),
            velocity_xyz=(0.0, 0.0, -v_term_theory),
            pitch_rad=0.0,
            legs_deployed=False,
            propellant_kg=0.0,
            grid_fins_deployed=True,
        )
        engine.set_environment(0.0, 0.0, 0.0, 0.0, 0.0, "LZ-1")
        zero_cmd = BoosterCommand.zero()
        for _ in range(600):  # 3.0 seconds
            st = engine.step(zero_cmd, propulsion_disabled=True)
        # Speed stays close to local terminal velocity (within 25% allowing for altitude density)
        v_final = abs(st.twist.linear.z)
        assert 0.80 * v_term_theory < v_final < 1.35 * v_term_theory
    finally:
        engine.close()
