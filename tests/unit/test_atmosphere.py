"""Unit tests validating the 7-layer 1976 US Standard Atmosphere against NASA/ICAO tables."""

from __future__ import annotations

import math

import pytest

from sim_core.config import load_app_config
from sim_core.infrastructure.aero.atmosphere import UsStandardAtmosphere1976

# Published NASA TM-X-74335 / US Standard Atmosphere (1976) geometric altitude reference table:
# (geometric_alt_m, temp_k, pressure_pa, density_kgpm3, speed_of_sound_mps)
_NASA_US76_TABLE: tuple[tuple[float, float, float, float, float], ...] = (
    (0.0, 288.15, 101325.0, 1.2250, 340.294),
    (5000.0, 255.676, 54048.3, 7.36429e-1, 320.545),
    (11000.0, 216.774, 22699.9, 3.64801e-1, 295.154),
    (15000.0, 216.650, 12111.8, 1.94755e-1, 295.069),
    (20000.0, 216.650, 5529.30, 8.89097e-2, 295.069),
    (25000.0, 221.552, 2549.22, 4.00839e-2, 298.389),
    (32000.0, 228.490, 889.063, 1.35551e-2, 303.025),
    (40000.0, 250.350, 287.143, 3.99568e-3, 317.190),
    (47000.0, 269.684, 115.851, 1.49651e-3, 329.210),
    (51000.0, 270.650, 70.4580, 9.06884e-4, 329.799),
    (60000.0, 247.021, 21.9587, 3.09678e-4, 315.074),
    (71000.0, 216.846, 4.47953, 7.19694e-5, 295.203),
    (80000.0, 198.639, 1.05247, 1.84579e-5, 282.536),
)

# Official US-76 Table 4 geopotential layer bases: (geopotential_m, T_b [K], P_b [Pa])
_US76_GEOPOTENTIAL_BASES: tuple[tuple[float, float, float], ...] = (
    (0.0, 288.15, 101325.0),
    (11000.0, 216.65, 22632.1),
    (20000.0, 216.65, 5474.89),
    (32000.0, 228.65, 868.019),
    (47000.0, 270.65, 110.906),
    (51000.0, 270.65, 66.9389),
    (71000.0, 214.65, 3.95642),
)


@pytest.fixture(scope="module")
def atmosphere() -> UsStandardAtmosphere1976:
    """Build the US-76 atmosphere strictly from configs/constants/atmosphere.yaml."""
    cfg = load_app_config()
    return UsStandardAtmosphere1976(cfg.atmosphere.isa)


@pytest.mark.parametrize(
    ("alt_m", "ref_temp_k", "ref_pressure_pa", "ref_density", "ref_sound_mps"),
    _NASA_US76_TABLE,
)
def test_us76_matches_nasa_tables_within_0_1_percent(
    atmosphere: UsStandardAtmosphere1976,
    alt_m: float,
    ref_temp_k: float,
    ref_pressure_pa: float,
    ref_density: float,
    ref_sound_mps: float,
) -> None:
    """Validate T_a, P_a, rho, and a within < 0.1% against NASA/ICAO 1976 tables (0-80 km)."""
    sample = atmosphere.sample(alt_m)
    assert sample.temperature_k == pytest.approx(ref_temp_k, rel=1e-3)
    assert sample.pressure_pa == pytest.approx(ref_pressure_pa, rel=1e-3)
    assert sample.density_kgpm3 == pytest.approx(ref_density, rel=1e-3)
    assert sample.speed_of_sound_mps == pytest.approx(ref_sound_mps, rel=1e-3)


@pytest.mark.parametrize(
    ("geopot_m", "ref_temp_k", "ref_pressure_pa"),
    _US76_GEOPOTENTIAL_BASES,
)
def test_us76_geopotential_layer_bases(
    atmosphere: UsStandardAtmosphere1976,
    geopot_m: float,
    ref_temp_k: float,
    ref_pressure_pa: float,
) -> None:
    """Validate all 7 US-76 Table 4 geopotential layer boundary temperatures and pressures."""
    r0 = 6_356_766.0
    geom_m = (r0 * geopot_m) / (r0 - geopot_m) if geopot_m > 0.0 else 0.0
    sample = atmosphere.sample(geom_m)
    assert sample.geopotential_altitude_m == pytest.approx(geopot_m, abs=1e-3)
    assert sample.temperature_k == pytest.approx(ref_temp_k, rel=1e-5)
    assert sample.pressure_pa == pytest.approx(ref_pressure_pa, rel=5e-4)


def test_sutherland_viscosity_and_inverse_square_gravity(
    atmosphere: UsStandardAtmosphere1976,
) -> None:
    """Verify Sutherland dynamic viscosity at sea level and inverse-square gravity g(h)."""
    sl = atmosphere.sample(0.0)
    # NASA US-76 sea-level dynamic viscosity: 1.7894e-5 Pa*s
    assert sl.dynamic_viscosity_pas == pytest.approx(1.7894e-5, rel=1e-3)
    assert sl.gravity_mps2 == pytest.approx(9.80665, rel=1e-6)

    alt_60km = atmosphere.sample(60_000.0)
    expected_g_60km = 9.80665 * (6_371_000.0 / 6_431_000.0) ** 2
    assert alt_60km.gravity_mps2 == pytest.approx(expected_g_60km, rel=1e-6)
    assert alt_60km.gravity_mps2 < sl.gravity_mps2

    alt_300km = atmosphere.sample(300_000.0)
    expected_g_300km = 9.80665 * (6_371_000.0 / 6_671_000.0) ** 2
    assert alt_300km.gravity_mps2 == pytest.approx(expected_g_300km, rel=1e-6)


def test_layer_continuity_monotonicity_and_high_altitude_tail(
    atmosphere: UsStandardAtmosphere1976,
) -> None:
    """Pressure and density must decrease monotonically and stay finite up to 300 km LEO."""
    prev_p = float("inf")
    prev_rho = float("inf")
    for alt_m in range(0, 90_000, 1000):
        s = atmosphere.sample(float(alt_m))
        assert s.pressure_pa < prev_p
        assert s.density_kgpm3 < prev_rho
        assert math.isfinite(s.temperature_k) and s.temperature_k > 100.0
        assert math.isfinite(s.speed_of_sound_mps) and s.speed_of_sound_mps > 200.0
        assert math.isfinite(s.dynamic_viscosity_pas) and s.dynamic_viscosity_pas > 0.0
        prev_p = s.pressure_pa
        prev_rho = s.density_kgpm3

    # Verify continuity right across the 86 km mesopause boundary
    below = atmosphere.sample(85_999.0)
    at_top = atmosphere.sample(86_000.0)
    above = atmosphere.sample(86_001.0)
    assert below.pressure_pa == pytest.approx(at_top.pressure_pa, rel=1e-3)
    assert above.pressure_pa == pytest.approx(at_top.pressure_pa, rel=1e-3)

    leo = atmosphere.sample(300_000.0)
    assert leo.pressure_pa >= 0.0
    assert leo.density_kgpm3 >= 0.0
    assert math.isfinite(leo.pressure_pa)
    assert math.isfinite(leo.density_kgpm3)
