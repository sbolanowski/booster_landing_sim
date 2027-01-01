"""Strict numerical parity tests (< 0.5% tolerance) between Python Phase 1 models and C++20."""

from __future__ import annotations

import math

import numpy as np
import pytest

from sim_core.config import load_app_config
from sim_core.infrastructure.aero.aerodynamics import CompressibleBoosterAeroModel
from sim_core.infrastructure.aero.aerothermal import AerothermalPlasmaModel
from sim_core.infrastructure.aero.atmosphere import UsStandardAtmosphere1976
from sim_core.infrastructure.native_physics import (
    CppAeroEvaluator,
    eval_us76_cpp,
    is_cpp_physics_available,
)

pytestmark = pytest.mark.skipif(
    not is_cpp_physics_available(),
    reason="C++20 shared library (ABI v2) not built",
)


@pytest.mark.parametrize(
    "alt_m",
    [0.0, 5_000.0, 11_000.0, 20_000.0, 32_000.0, 47_000.0, 60_000.0, 80_000.0, 120_000.0],
)
def test_cpp_python_us76_atmosphere_parity(alt_m: float) -> None:
    """Verify exact (< 0.01%) parity between C++20 and Python 7-layer US-76 atmosphere."""
    cfg = load_app_config()
    py_atm = UsStandardAtmosphere1976(cfg.atmosphere.isa).sample(alt_m)
    cpp_atm = eval_us76_cpp(cfg, alt_m)
    assert cpp_atm is not None

    assert cpp_atm.temperature_k == pytest.approx(py_atm.temperature_k, rel=1e-4)
    assert cpp_atm.pressure_pa == pytest.approx(py_atm.pressure_pa, rel=1e-4)
    assert cpp_atm.density_kgpm3 == pytest.approx(py_atm.density_kgpm3, rel=1e-4)
    assert cpp_atm.dynamic_viscosity_pas == pytest.approx(py_atm.dynamic_viscosity_pas, rel=1e-4)
    assert cpp_atm.speed_of_sound_mps == pytest.approx(py_atm.speed_of_sound_mps, rel=1e-4)
    assert cpp_atm.gravity_mps2 == pytest.approx(py_atm.gravity_mps2, rel=1e-6)
    assert cpp_atm.layer_index == py_atm.layer_index


@pytest.mark.parametrize(
    ("alt_m", "vx", "vy", "vz", "pitch_deg", "throttle", "fins_rad"),
    [
        # Subsonic approach with crosswind & grid-fin steering
        (2_500.0, 22.0, -15.0, -95.0, 8.0, 0.0, [0.10, -0.06, -0.10, 0.06]),
        # Transonic wave-drag peak (Mach ~1.05) with non-zero AoA
        (9_500.0, 45.0, -20.0, -315.0, 12.0, 0.0, [0.15, 0.12, -0.15, -0.12]),
        # Supersonic Entry Burn (SRP active, 3-engine equivalent throttle 0.85)
        (36_000.0, 180.0, -40.0, -1420.0, 10.0, 0.85, [0.05, -0.08, -0.05, 0.08]),
        # Hypersonic ballistic plasma blackout (Mach ~5.5, 42 km)
        (42_000.0, 240.0, 30.0, -1720.0, 6.0, 0.0, [0.08, -0.10, -0.08, 0.10]),
        # High-altitude ascent (must produce zero reentry plasma in both engines)
        (30_000.0, 220.0, 0.0, +1350.0, 15.0, 1.0, [0.0, 0.0, 0.0, 0.0]),
    ],
)
def test_cpp_python_phase1_aero_and_plasma_parity_within_0_5_percent(
    alt_m: float,
    vx: float,
    vy: float,
    vz: float,
    pitch_deg: float,
    throttle: float,
    fins_rad: list[float],
) -> None:
    """Verify < 0.5% parity between C++20 and Python Phase 1 aero, CP shift, and plasma f_p."""
    cfg = load_app_config(mission_relpath="missions/phase1_reentry_ballistic.yaml")
    atm_model = UsStandardAtmosphere1976(cfg.atmosphere.isa)
    aero_model = CompressibleBoosterAeroModel(cfg.atmosphere.aerodynamics, cfg.booster)
    atp_model = AerothermalPlasmaModel(
        atp_config=cfg.atmosphere.aerothermal_plasma,
        reference_area_m2=cfg.atmosphere.aerodynamics.reference_area_m2,
        gamma=cfg.atmosphere.isa.heat_capacity_ratio_gamma,
    )
    cpp_eval = CppAeroEvaluator(cfg)

    p_rad = math.radians(pitch_deg)
    rot_mat = np.array(
        [
            [math.cos(p_rad), 0.0, math.sin(p_rad)],
            [0.0, 1.0, 0.0],
            [-math.sin(p_rad), 0.0, math.cos(p_rad)],
        ],
        dtype=np.float64,
    )
    wind = (6.0, -3.5, 0.5)
    ang_vel_b = (0.04, -0.08, 0.02)
    com_z = 18.45
    tps_init = 420.0
    dt = 0.005

    # Python reference evaluation
    atm_py = atm_model.sample(alt_m)
    v_air_w = np.array([vx - wind[0], vy - wind[1], vz - wind[2]], dtype=np.float64)
    v_air_b = rot_mat.T @ v_air_w
    speed = float(np.linalg.norm(v_air_w))
    aero_py = aero_model.evaluate(
        vel_air_body_mps=(float(v_air_b[0]), float(v_air_b[1]), float(v_air_b[2])),
        ang_vel_body_radps=ang_vel_b,
        air_density_kgpm3=atm_py.density_kgpm3,
        speed_of_sound_mps=atm_py.speed_of_sound_mps,
        com_z_from_base_m=com_z,
        grid_fins_rad=(fins_rad[0], fins_rad[1], fins_rad[2], fins_rad[3]),
        grid_fins_progress=1.0,
        include_cp_moment=True,
    )
    force_w_py = rot_mat @ np.array(aero_py.force_body_n, dtype=np.float64)
    atp_model._tps_temp_k = tps_init
    atp_py = atp_model.step(
        altitude_m=alt_m,
        air_density_kgpm3=atm_py.density_kgpm3,
        ambient_temp_k=atm_py.temperature_k,
        airspeed_mps=speed,
        mach=aero_py.mach,
        vz_mps=vz,
        aoa_retro_deg=aero_py.aoa_retro_deg,
        throttle=throttle,
        dt=dt,
    )

    # C++20 evaluation
    cpp_out = cpp_eval.evaluate(
        alt_m=alt_m,
        agl_m=alt_m,
        vel_x=vx,
        vel_y=vy,
        vel_z=vz,
        wind_x=wind[0],
        wind_y=wind[1],
        wind_z=wind[2],
        rot_mat_flat=rot_mat.reshape(9),
        grid_fins_rad=fins_rad,
        fins_progress=1.0,
        throttle=throttle,
        filtered_thrust_n=throttle * cfg.booster.propulsion.max_thrust_vac_n,
        total_mass_kg=31_000.0,
        tps_temp_k=tps_init,
        soot_index=0.0,
        dt=dt,
        ang_vel_b=ang_vel_b,
        com_z_from_base_m=com_z,
    )

    # Strict < 0.5% relative parity across every aerodynamic, thermal, and plasma field
    assert cpp_out.mach == pytest.approx(aero_py.mach, rel=5e-3, abs=1e-6)
    assert cpp_out.dynamic_pressure_kpa == pytest.approx(
        aero_py.dynamic_pressure_pa * 1e-3, rel=5e-3, abs=1e-6
    )
    assert cpp_out.axial_cd == pytest.approx(aero_py.axial_cd, rel=5e-3)
    assert cpp_out.normal_cn == pytest.approx(aero_py.normal_cn, rel=5e-3, abs=1e-6)
    assert cpp_out.cp_z_from_base_m == pytest.approx(aero_py.cp_z_from_base_m, rel=5e-3)
    assert cpp_out.aoa_retro_deg == pytest.approx(aero_py.aoa_retro_deg, rel=5e-3, abs=1e-4)

    for axis in range(3):
        assert cpp_out.drag_w[axis] == pytest.approx(float(force_w_py[axis]), rel=5e-3, abs=1.0)
        assert cpp_out.fin_torque_b[axis] == pytest.approx(
            aero_py.torque_body_nm[axis], rel=5e-3, abs=1.0
        )

    assert cpp_out.heat_flux_kwpm2 == pytest.approx(atp_py.heat_flux_kwpm2, rel=5e-3, abs=1e-4)
    assert cpp_out.tps_temp_k == pytest.approx(atp_py.tps_temp_k, rel=5e-3, abs=1e-4)
    assert cpp_out.plasma_frequency_ghz == pytest.approx(
        atp_py.plasma_frequency_ghz, rel=5e-3, abs=1e-4
    )
    assert cpp_out.plasma_index == pytest.approx(atp_py.plasma_index, rel=5e-3, abs=1e-4)
    assert bool(cpp_out.plasma_blackout) is atp_py.plasma_blackout
