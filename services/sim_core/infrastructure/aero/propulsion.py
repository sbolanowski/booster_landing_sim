"""Pressure-dependent Merlin propulsion, dynamic CoM/inertia tensor, and FLAMEOUT cutoff."""

from __future__ import annotations

import math
from dataclasses import dataclass

from sim_core.config.models import BoosterConfig


@dataclass(frozen=True, slots=True)
class MassProperties:
    """Instantaneous booster total mass, axial CoM, and principal moments of inertia."""

    total_mass_kg: float
    propellant_mass_kg: float
    propellant_fill_fraction: float
    com_z_from_base_m: float
    com_z_shift_from_wet_m: float
    ixx_iyy_kgm2: float
    izz_kgm2: float


@dataclass(frozen=True, slots=True)
class PropulsionEvaluation:
    """Ambient-pressure-adjusted propulsion capability and throttle-enforced target thrust."""

    pressure_ratio: float
    single_engine_max_thrust_n: float
    cluster_max_thrust_n: float
    isp_s: float
    effective_throttle: float
    target_thrust_n: float
    flameout: bool


class RocketPropulsionModel:
    """Falcon 9 Block 5 Merlin propulsion and dynamic mass-property model.

    Interpolates single-engine maximum thrust ``T(P_a)`` and specific impulse ``Isp(P_a)``
    between sea-level and vacuum conditions as a function of ambient static pressure, enforces
    the real Merlin deep-throttle floor ``u_th in {0} U [0.40, 1.0]`` when hover assist is
    disabled, integrates propellant burn ``dm/dt = -T / (Isp * g0)`` with instant ``FLAMEOUT``
    cutoff, and computes shifting axial CoM ``z_CoM(m_prop)`` and inertia ``I(m_prop)``.
    """

    def __init__(
        self,
        booster_config: BoosterConfig,
        sea_level_pressure_pa: float = 101325.0,
    ) -> None:
        """Store immutable booster mass, geometry, and propulsion specs from YAML."""
        self._geom = booster_config.geometry
        self._mass = booster_config.mass
        self._prop = booster_config.propulsion
        self._p_sl = max(1.0, sea_level_pressure_pa)

    def compute_mass_properties(self, propellant_kg: float) -> MassProperties:
        """Compute instantaneous total mass, axial CoM, CoM shift, and principal inertias."""
        prop_clamped = max(0.0, propellant_kg)
        total_mass = self._mass.dry_mass_kg + prop_clamped
        fill_frac = max(0.0, min(1.0, prop_clamped / self._mass.max_reentry_propellant_kg))
        com_z = self._geom.com_z_dry_from_base_m + fill_frac * (
            self._geom.com_z_wet_from_base_m - self._geom.com_z_dry_from_base_m
        )
        com_shift = com_z - self._geom.com_z_wet_from_base_m
        ixx = self._mass.dry_inertia_ixx_iyy_kgm2 + fill_frac * (
            self._mass.wet_inertia_ixx_iyy_kgm2 - self._mass.dry_inertia_ixx_iyy_kgm2
        )
        izz = self._mass.dry_inertia_izz_kgm2 + fill_frac * (
            self._mass.wet_inertia_izz_kgm2 - self._mass.dry_inertia_izz_kgm2
        )
        return MassProperties(
            total_mass_kg=total_mass,
            propellant_mass_kg=prop_clamped,
            propellant_fill_fraction=fill_frac,
            com_z_from_base_m=com_z,
            com_z_shift_from_wet_m=com_shift,
            ixx_iyy_kgm2=ixx,
            izz_kgm2=izz,
        )

    def ambient_performance(
        self, ambient_pressure_pa: float, healthy_engines: int = 1
    ) -> tuple[float, float, float, float]:
        """Return ``(pressure_ratio, single_max_thrust_n, cluster_max_thrust_n, isp_s)``."""
        p_ratio = max(0.0, min(1.0, ambient_pressure_pa / self._p_sl))
        single_max_n = self._prop.max_thrust_vac_n - p_ratio * (
            self._prop.max_thrust_vac_n - self._prop.max_thrust_sl_n
        )
        isp_s = self._prop.isp_vac_s - p_ratio * (self._prop.isp_vac_s - self._prop.isp_sl_s)
        count = max(0, healthy_engines)
        return (p_ratio, single_max_n, single_max_n * count, isp_s)

    def apply_throttle_floor(self, requested_throttle: float, enforce_floor: bool) -> float:
        """Apply real Merlin deep-throttle floor ``u in {0} U [min_active_throttle, max]``."""
        if requested_throttle <= 1e-4:
            return 0.0
        clamped = min(self._prop.max_throttle, requested_throttle)
        if enforce_floor:
            return max(self._prop.min_active_throttle, clamped)
        return max(0.0, clamped)

    def evaluate_command(
        self,
        requested_throttle: float,
        ambient_pressure_pa: float,
        healthy_engines: int,
        propellant_kg: float,
        enforce_throttle_floor: bool,
    ) -> PropulsionEvaluation:
        """Evaluate ambient-pressure thrust, Isp, throttle floor, and flameout status."""
        p_ratio, single_max_n, cluster_max_n, isp_s = self.ambient_performance(
            ambient_pressure_pa=ambient_pressure_pa,
            healthy_engines=healthy_engines,
        )
        if propellant_kg <= 0.0 or healthy_engines <= 0:
            return PropulsionEvaluation(
                pressure_ratio=p_ratio,
                single_engine_max_thrust_n=single_max_n,
                cluster_max_thrust_n=cluster_max_n,
                isp_s=isp_s,
                effective_throttle=0.0,
                target_thrust_n=0.0,
                flameout=propellant_kg <= 0.0,
            )

        eff_throttle = self.apply_throttle_floor(requested_throttle, enforce_throttle_floor)
        return PropulsionEvaluation(
            pressure_ratio=p_ratio,
            single_engine_max_thrust_n=single_max_n,
            cluster_max_thrust_n=cluster_max_n,
            isp_s=isp_s,
            effective_throttle=eff_throttle,
            target_thrust_n=eff_throttle * cluster_max_n,
            flameout=False,
        )

    def deplete_propellant(
        self,
        propellant_kg: float,
        thrust_n: float,
        isp_s: float,
        dt: float,
    ) -> tuple[float, float, bool]:
        """Integrate ``dm/dt = -T / (Isp * g0)`` -> ``(remaining_kg, burned_kg, flameout)``."""
        if propellant_kg <= 0.0:
            return (0.0, 0.0, True)
        if thrust_n <= 0.0 or dt <= 0.0 or isp_s <= 0.0:
            return (propellant_kg, 0.0, False)

        dm_kg = (thrust_n * dt) / (isp_s * self._prop.standard_gravity_mps2)
        if dm_kg >= propellant_kg:
            return (0.0, propellant_kg, True)
        return (propellant_kg - dm_kg, dm_kg, False)

    def tsiolkovsky_delta_v_mps(
        self, initial_mass_kg: float, final_mass_kg: float, isp_s: float
    ) -> float:
        """Compute exact analytical Tsiolkovsky ideal delta-v in m/s."""
        if initial_mass_kg <= final_mass_kg or final_mass_kg <= 0.0 or isp_s <= 0.0:
            return 0.0
        return isp_s * self._prop.standard_gravity_mps2 * math.log(initial_mass_kg / final_mass_kg)
