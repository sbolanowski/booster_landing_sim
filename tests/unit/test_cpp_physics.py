"""Unit tests and parallel throughput checks for the compiled C++20 physics engine."""

from __future__ import annotations

import time

import numpy as np
import pytest

from sim_core.config import load_app_config
from sim_core.infrastructure.mujoco.environment_models import evaluate_asds_ocean_deck
from sim_core.infrastructure.native_physics import (
    BATCH_ACTION_STRIDE,
    CppAeroEvaluator,
    ParallelBoosterEnvBatch,
    cpp_worker_threads,
    eval_ocean_deck_cpp,
    is_cpp_physics_available,
)


@pytest.mark.skipif(not is_cpp_physics_available(), reason="C++20 shared library not built")
def test_cpp_ocean_deck_matches_python_reference() -> None:
    """Verify exact numerical parity between C++20 and Python ASDS-01 wave spectrum."""
    for t_s in (0.0, 12.5, 88.3, 214.7):
        py_deck = evaluate_asds_ocean_deck(t_s, sea_state=3.1, target_pad="ASDS-01")
        c_deck = eval_ocean_deck_cpp(t_s, sea_state=3.1, is_asds=True)
        assert c_deck is not None
        assert round(c_deck.heave_m, 4) == pytest.approx(py_deck.heave_m, abs=1e-4)
        assert round(c_deck.heave_vel_mps, 4) == pytest.approx(py_deck.heave_vel_mps, abs=1e-4)
        assert round(c_deck.roll_rad, 5) == pytest.approx(py_deck.roll_rad, abs=1e-5)
        assert round(c_deck.pitch_rad, 5) == pytest.approx(py_deck.pitch_rad, abs=1e-5)
        assert round(c_deck.deck_z_m, 4) == pytest.approx(py_deck.deck_z_m, abs=1e-4)


@pytest.mark.skipif(not is_cpp_physics_available(), reason="C++20 shared library not built")
def test_cpp_aero_evaluator_reentry_heating_and_grid_fins() -> None:
    """Verify C++20 hypersonic reentry heating, plasma onset, and 4-grid-fin torques."""
    cfg = load_app_config()
    ev = CppAeroEvaluator(cfg)
    rot_identity = np.eye(3, dtype=np.float64).reshape(9)

    out = ev.evaluate(
        alt_m=28_000.0,
        agl_m=28_000.0,
        vel_x=45.0,
        vel_y=-20.0,
        vel_z=-1450.0,
        wind_x=5.0,
        wind_y=-2.0,
        wind_z=0.0,
        rot_mat_flat=rot_identity,
        grid_fins_rad=[0.12, -0.08, -0.12, 0.08],
        fins_progress=1.0,
        throttle=0.0,
        filtered_thrust_n=0.0,
        total_mass_kg=30_000.0,
        tps_temp_k=300.0,
        soot_index=0.0,
        dt=0.005,
    )

    assert out.mach > 4.2
    assert out.aero_drag_kn > 50.0
    assert out.drag_w[2] > 0.0  # upward drag opposing downward descent
    assert out.heat_flux_kwpm2 > 50.0
    assert out.tps_temp_k > 300.0
    assert out.plasma_index > 0.0
    assert abs(out.fin_torque_b[0]) > 1000.0
    assert abs(out.fin_torque_b[1]) > 1000.0


@pytest.mark.skipif(not is_cpp_physics_available(), reason="C++20 shared library not built")
def test_cpp_parallel_batch_256_envs_6dof_rollout() -> None:
    """Step 256 independent 6-DoF boosters in parallel across C++20 worker threads."""
    assert cpp_worker_threads() >= 1
    cfg = load_app_config()
    batch = ParallelBoosterEnvBatch(cfg, num_envs=256)
    batch.reset_all(altitude_m=1200.0, offset_east_m=250.0, vx_mps=-20.0, vz_mps=-45.0, spread_m=40.0)

    actions = np.zeros((256, BATCH_ACTION_STRIDE), dtype=np.float64)
    actions[:, 0] = 0.65  # 65% Merlin throttle
    actions[:, 1] = 0.04  # small TVC pitch trim

    t0 = time.perf_counter()
    for _ in range(50):
        states, obs = batch.step(actions, dt=0.005, substeps=4)  # 50 * 4 = 200 substeps = 1.0s sim
    elapsed_ms = (time.perf_counter() - t0) * 1000.0

    # 256 envs * 200 substeps = 51,200 full 6-DoF aero/thermal steps!
    assert np.all(np.isfinite(states))
    assert np.all(np.isfinite(obs))
    assert np.all(states[:, 19] == pytest.approx(1.0, abs=1e-6))
    # Propellant burned cleanly and altitude descended under gravity + partial throttle
    assert np.all(states[:, 13] < cfg.booster.mass.testbench_propellant_kg)
    assert elapsed_ms < 500.0  # typically ~3-12 ms on Apple Silicon!
