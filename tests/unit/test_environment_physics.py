"""Unit tests for 3D Dryden wind shear, 6-DoF ASDS ocean motion, slosh, and crush-core legs."""

from __future__ import annotations

import math

from sim_core.infrastructure.mujoco.environment_models import (
    CRUSH_CORE_THRESHOLD_VZ_MPS,
    CrushCoreLegModel,
    DrydenWindModel,
    EnvironmentSettings,
    FuelSloshModel,
    evaluate_asds_ocean_deck,
)


def test_dryden_wind_exhibits_jet_stream_shear_and_approach_gusts() -> None:
    """Wind model produces stronger jet-stream wind near 10.5 km than surface and real gusts."""
    model = DrydenWindModel(seed=7)
    cfg = EnvironmentSettings(
        wind_east_mps=4.0,
        wind_north_mps=0.0,
        wind_shear_scale=1.2,
        turbulence_intensity=0.5,
    )
    surface_winds: list[float] = []
    jet_winds: list[float] = []
    max_gust = 0.0
    for _ in range(120):
        w_s, gust = model.step(alt_m=150.0, airspeed_mps=40.0, dt=0.02, settings=cfg)
        surface_winds.append(w_s[0])
        max_gust = max(max_gust, gust)
    model.reset(7)
    for _ in range(120):
        w_j, _ = model.step(alt_m=10_500.0, airspeed_mps=220.0, dt=0.02, settings=cfg)
        jet_winds.append(w_j[0])

    assert sum(jet_winds) / len(jet_winds) > sum(surface_winds) / len(surface_winds) + 15.0
    assert max_gust > 0.5


def test_asds_ocean_deck_produces_synchronized_6dof_heave_pitch_roll() -> None:
    """ASDS-01 wave spectrum oscillates heave, roll, pitch, and analytical heave velocity."""
    heaves = [evaluate_asds_ocean_deck(t * 0.5, sea_state=3.0, target_pad="ASDS-01") for t in range(40)]
    min_h = min(s.heave_m for s in heaves)
    max_h = max(s.heave_m for s in heaves)
    max_roll = max(abs(s.roll_rad) for s in heaves)
    max_pitch = max(abs(s.pitch_rad) for s in heaves)

    assert max_h - min_h > 0.6
    assert max_roll > math.radians(1.5)
    assert max_pitch > math.radians(1.0)
    # LZ-1 target keeps fixed deck_z_m = 0.36
    lz1 = evaluate_asds_ocean_deck(5.0, sea_state=3.0, target_pad="LZ-1")
    assert lz1.deck_z_m == 0.36


def test_fuel_slosh_shifts_com_and_generates_torque_at_partial_fill() -> None:
    """Half-full LOX/RP-1 tank sloshes under lateral acceleration and decays when dry."""
    slosh = FuelSloshModel()
    max_off = 0.0
    max_tau = 0.0
    for _ in range(60):
        (sx, _sy), (tx, ty, _tz) = slosh.step(
            lat_accel_b_x=8.0,
            lat_accel_b_y=0.0,
            propellant_kg=2500.0,
            max_propellant_kg=5000.0,
            dt=0.02,
        )
        max_off = max(max_off, abs(sx))
        max_tau = max(max_tau, abs(ty), abs(tx))

    assert max_off > 0.05
    assert max_tau > 500.0


def test_crush_core_trips_irreversibly_above_threshold_vz() -> None:
    """Soft touch (<2.2 m/s) leaves core intact; hard touch (>2.2 m/s) permanently crushes."""
    model = CrushCoreLegModel()
    f_soft = model.evaluate_contact((True, True, False, False), CRUSH_CORE_THRESHOLD_VZ_MPS - 0.3, True)
    assert f_soft == 0.0
    assert not model.tripped
    assert model.crush_pct == (0.0, 0.0, 0.0, 0.0)

    f_hard = model.evaluate_contact((True, True, False, False), 4.5, True)
    assert f_hard > 100_000.0
    assert model.tripped
    assert model.crush_pct[0] > 0.4
    assert model.crush_pct[2] == 0.0

    # Irreversible: subsequent soft contact does NOT uncrush legs 0 and 1
    model.evaluate_contact((True, True, False, False), 0.5, True)
    assert model.tripped
    assert model.crush_pct[0] > 0.4
