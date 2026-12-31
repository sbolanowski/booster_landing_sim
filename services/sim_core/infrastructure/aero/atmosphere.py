"""7-layer 1976 US Standard Atmosphere (0-86 km) and inverse-square planetary gravity."""

from __future__ import annotations

import math
from dataclasses import dataclass

from sim_core.config.models import IsaReferenceConfig


@dataclass(frozen=True, slots=True)
class AtmosphereSample:
    """Instantaneous atmospheric state and local gravity at a geometric altitude."""

    geometric_altitude_m: float
    geopotential_altitude_m: float
    temperature_k: float
    pressure_pa: float
    density_kgpm3: float
    dynamic_viscosity_pas: float
    speed_of_sound_mps: float
    gravity_mps2: float
    layer_index: int


class UsStandardAtmosphere1976:
    """Exact 7-layer 1976 US Standard Atmosphere (0-86 km) with smooth thermospheric tail.

    Computes geopotential altitude ``H = r0 * z / (r0 + z)``, ambient temperature ``T_a``,
    barometric static pressure ``P_a``, ideal-gas air density ``rho``, Sutherland dynamic
    viscosity ``mu``, local speed of sound ``a``, and inverse-square Earth gravity ``g(h)``.
    All layer base altitudes, lapse rates, and physical constants are read strictly from
    ``configs/constants/atmosphere.yaml``.
    """

    def __init__(self, config: IsaReferenceConfig) -> None:
        """Precompute base temperature and static pressure at every layer boundary."""
        self._cfg = config
        self._g0 = config.standard_gravity_mps2
        self._r_gas = config.specific_gas_constant_j_pkgk
        self._gamma = config.heat_capacity_ratio_gamma
        self._r_earth = config.earth_mean_radius_m
        self._r0 = config.geopotential_earth_radius_m
        self._suth_beta = config.sutherland_beta_kg_m_s_k05
        self._suth_s = config.sutherland_temp_k
        self._max_std_alt_m = config.max_standard_altitude_m

        self._base_h: list[float] = []
        self._lapse: list[float] = []
        self._base_t: list[float] = []
        self._base_p: list[float] = []

        t_curr = config.sea_level_temperature_k
        p_curr = config.sea_level_pressure_pa
        prev_h = config.layers[0].base_geopotential_m
        prev_l = config.layers[0].lapse_rate_kpm

        for idx, layer in enumerate(config.layers):
            h_b = layer.base_geopotential_m
            if idx > 0:
                dh = h_b - prev_h
                t_next = t_curr + prev_l * dh
                if abs(prev_l) < 1e-12:
                    p_curr = p_curr * math.exp(-self._g0 * dh / (self._r_gas * t_curr))
                else:
                    exponent = -self._g0 / (self._r_gas * prev_l)
                    p_curr = p_curr * ((t_next / t_curr) ** exponent)
                t_curr = t_next

            self._base_h.append(h_b)
            self._lapse.append(layer.lapse_rate_kpm)
            self._base_t.append(t_curr)
            self._base_p.append(p_curr)
            prev_h = h_b
            prev_l = layer.lapse_rate_kpm

        # Precompute mesopause ceiling (86 km geometric) for continuous upper-atmosphere tail
        self._max_std_geopot_m = self.geopotential_altitude_m(self._max_std_alt_m)
        top_t, top_p, _ = self._evaluate_standard_tp(self._max_std_geopot_m)
        self._top_temp_k = top_t
        self._top_pressure_pa = top_p
        g_top = self.gravity_mps2(self._max_std_alt_m)
        self._upper_scale_height_m = (self._r_gas * top_t) / g_top

    @property
    def sea_level_pressure_pa(self) -> float:
        """Return reference sea-level static pressure in Pascals."""
        return self._cfg.sea_level_pressure_pa

    @property
    def standard_gravity_mps2(self) -> float:
        """Return sea-level standard gravitational acceleration ``g0`` in m/s^2."""
        return self._g0

    def geopotential_altitude_m(self, geometric_altitude_m: float) -> float:
        """Convert geometric altitude ``z`` to US-76 geopotential altitude ``H``."""
        z = max(0.0, geometric_altitude_m)
        return (self._r0 * z) / (self._r0 + z)

    def gravity_mps2(self, geometric_altitude_m: float) -> float:
        """Compute inverse-square planetary gravitational acceleration ``g(h)`` in m/s^2."""
        z = max(0.0, geometric_altitude_m)
        ratio = self._r_earth / (self._r_earth + z)
        return self._g0 * ratio * ratio

    def dynamic_viscosity_pas(self, temperature_k: float) -> float:
        """Compute dynamic air viscosity ``mu(T)`` via Sutherland's law (Pa*s)."""
        t_pos = max(1.0, temperature_k)
        return (self._suth_beta * t_pos * math.sqrt(t_pos)) / (t_pos + self._suth_s)

    def _evaluate_standard_tp(self, geopotential_m: float) -> tuple[float, float, int]:
        """Evaluate ``(temperature_k, pressure_pa, layer_index)`` inside the 7 standard layers."""
        layer_idx = 0
        num_layers = len(self._base_h)
        while layer_idx + 1 < num_layers and geopotential_m >= self._base_h[layer_idx + 1]:
            layer_idx += 1

        h_b = self._base_h[layer_idx]
        l_b = self._lapse[layer_idx]
        t_b = self._base_t[layer_idx]
        p_b = self._base_p[layer_idx]
        dh = geopotential_m - h_b

        if abs(l_b) < 1e-12:
            temp_k = t_b
            pressure_pa = p_b * math.exp(-self._g0 * dh / (self._r_gas * t_b))
        else:
            temp_k = t_b + l_b * dh
            exponent = -self._g0 / (self._r_gas * l_b)
            pressure_pa = p_b * ((temp_k / t_b) ** exponent)
        return (temp_k, pressure_pa, layer_idx)

    def sample(self, geometric_altitude_m: float) -> AtmosphereSample:
        """Sample full 1976 US Standard Atmosphere and inverse-square gravity at ``z`` [m]."""
        z = max(0.0, geometric_altitude_m)
        h_geopot = self.geopotential_altitude_m(z)
        g_local = self.gravity_mps2(z)

        if z <= self._max_std_alt_m:
            temp_k, pressure_pa, layer_idx = self._evaluate_standard_tp(h_geopot)
        else:
            # Smooth isothermal exponential tail above 86 km mesopause up to orbital vacuum
            dz_above = z - self._max_std_alt_m
            temp_k = self._top_temp_k
            pressure_pa = self._top_pressure_pa * math.exp(-dz_above / self._upper_scale_height_m)
            layer_idx = len(self._base_h) - 1

        density = pressure_pa / (self._r_gas * temp_k) if pressure_pa > 0.0 else 0.0
        viscosity = self.dynamic_viscosity_pas(temp_k)
        sound_speed = math.sqrt(self._gamma * self._r_gas * temp_k)

        return AtmosphereSample(
            geometric_altitude_m=z,
            geopotential_altitude_m=h_geopot,
            temperature_k=temp_k,
            pressure_pa=pressure_pa,
            density_kgpm3=density,
            dynamic_viscosity_pas=viscosity,
            speed_of_sound_mps=sound_speed,
            gravity_mps2=g_local,
            layer_index=layer_idx,
        )
