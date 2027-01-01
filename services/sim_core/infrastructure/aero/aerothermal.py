"""Sutton-Graves aerothermal heating, TPS thermal balance, and shock-layer plasma frequency f_p."""

from __future__ import annotations

import math
from dataclasses import dataclass

from sim_core.config.models import AeroThermalPlasmaConfig

_STEFAN_BOLTZMANN: float = 5.670374419e-8


@dataclass(frozen=True, slots=True)
class AerothermalEvaluation:
    """Instantaneous convective heating, TPS temperature, shock temperature, and plasma state."""

    heat_flux_kwpm2: float
    tps_temp_k: float
    stagnation_temp_k: float
    electron_density_m3: float
    plasma_frequency_ghz: float
    plasma_index: float
    plasma_blackout: bool
    soot_index: float
    prandtl_glauert_index: float


class AerothermalPlasmaModel:
    """Sutton-Graves convective heating, lumped TPS shield, and Langmuir plasma blackout model.

    Models:
      - Stagnation convective heat flux ``q_dot = k_SG * sqrt(rho / R_n) * V^3 * eta_SRP`` with
        Supersonic Retropropulsion (SRP) bow-shock thermal attenuation during Entry Burn.
      - Lumped octaweb TPS temperature ``T_tps`` integrating convective load minus
        Stefan-Boltzmann radiative cooling ``eps * sigma * (T_tps^4 - T_a^4)``.
      - Real-gas corrected post-shock stagnation temperature ``T_0``, shock-layer electron
        density ``n_e(T_0, rho)``, Langmuir cutoff frequency ``f_p = 8.979e-9 * sqrt(n_e)`` [GHz],
        and RF/GPS L1 blackout flag ``f_p >= f_GPS`` (1.57542 GHz).
      - Progressive fuselage carbon soot and Mach 1.0 Prandtl-Glauert transonic condensation cone.
    """

    def __init__(
        self,
        atp_config: AeroThermalPlasmaConfig,
        reference_area_m2: float,
        gamma: float = 1.4,
    ) -> None:
        """Initialize thermal shield state from YAML aerothermal & plasma constants."""
        self._cfg = atp_config
        self._ref_area = max(0.1, reference_area_m2)
        self._gamma = gamma
        self._tps_temp_k = atp_config.tps_initial_temp_k
        self._soot_index = 0.0

    @property
    def tps_temp_k(self) -> float:
        """Return current octaweb TPS temperature in Kelvin."""
        return self._tps_temp_k

    @property
    def soot_index(self) -> float:
        """Return accumulated lower-fuselage carbon soot index in [0, 1]."""
        return self._soot_index

    def reset(self) -> None:
        """Reset TPS temperature and fuselage carbon soot to nominal pre-flight baseline."""
        self._tps_temp_k = self._cfg.tps_initial_temp_k
        self._soot_index = 0.0

    def stagnation_temperature_k(
        self, ambient_temp_k: float, mach: float, srp_active: bool = False
    ) -> float:
        """Compute real-gas-corrected post-shock stagnation temperature ``T_0`` in Kelvin."""
        cfg = self._cfg
        t_ideal = ambient_temp_k * (1.0 + 0.5 * (self._gamma - 1.0) * mach * mach)
        excess = max(0.0, t_ideal - cfg.real_gas_onset_temp_k)
        t_real = ambient_temp_k + (t_ideal - ambient_temp_k) / (
            1.0 + cfg.real_gas_dissociation_coeff_per_k * excess
        )
        if srp_active:
            # Supersonic retropropulsion plume displaces the bow shock and lowers wake T0
            wake_factor = cfg.srp_wake_stagnation_temp_factor
            t_real = ambient_temp_k + (t_real - ambient_temp_k) * wake_factor
        return max(ambient_temp_k, t_real)

    def shock_electron_density_m3(
        self,
        stagnation_temp_k: float,
        air_density_kgpm3: float,
        mach: float,
        is_tail_first_reentry: bool,
    ) -> float:
        """Compute shock-layer free electron density ``n_e(T_0, rho)`` in m^-3."""
        cfg = self._cfg
        if (
            not is_tail_first_reentry
            or mach < cfg.ionization_onset_mach
            or stagnation_temp_k < cfg.ionization_min_stagnation_temp_k
            or air_density_kgpm3 <= 1e-9
        ):
            return 0.0

        rho_term = math.pow(
            air_density_kgpm3 / cfg.ionization_ref_density_kgpm3,
            cfg.ionization_density_exponent,
        )
        boltzmann = math.exp(-cfg.ionization_activation_temp_k / stagnation_temp_k)
        # Smooth Mach taper so the plasma sheath fades out cleanly instead of switching off
        taper_span = cfg.ionization_full_mach - cfg.ionization_onset_mach
        mach_taper = max(0.0, min(1.0, (mach - cfg.ionization_onset_mach) / taper_span))
        return float(cfg.ionization_prefactor_m3 * rho_term * boltzmann * mach_taper)

    def plasma_frequency_ghz(self, electron_density_m3: float) -> float:
        """Compute Langmuir plasma cutoff frequency ``f_p`` in GHz from ``n_e`` [m^-3]."""
        if electron_density_m3 <= 0.0:
            return 0.0
        return self._cfg.langmuir_ghz_per_sqrt_ne * math.sqrt(electron_density_m3)

    def step(
        self,
        altitude_m: float,
        air_density_kgpm3: float,
        ambient_temp_k: float,
        airspeed_mps: float,
        mach: float,
        vz_mps: float,
        aoa_retro_deg: float,
        throttle: float,
        dt: float,
    ) -> AerothermalEvaluation:
        """Advance TPS thermal balance, soot accumulation, and shock-layer plasma physics."""
        cfg = self._cfg
        # Octaweb stagnation heating & plasma sheath occur strictly during tail-first reentry
        is_tail_first_reentry = vz_mps < -25.0 and aoa_retro_deg < 80.0
        srp_active = is_tail_first_reentry and throttle > 0.20 and mach > 2.0

        # Smooth SRP plume-shock thermal attenuation proportional to active throttle
        if srp_active:
            throttle_frac = max(0.0, min(1.0, (throttle - 0.20) / 0.80))
            srp_factor = 1.0 - throttle_frac * (1.0 - cfg.srp_entry_burn_heat_attenuation)
        else:
            srp_factor = 1.0

        raw_q_dot_wpm2 = (
            cfg.sutton_graves_k
            * math.sqrt(max(0.0, air_density_kgpm3) / cfg.effective_blunt_radius_m)
            * (airspeed_mps * airspeed_mps * airspeed_mps)
            * srp_factor
        )
        q_dot_wpm2 = raw_q_dot_wpm2 if is_tail_first_reentry else raw_q_dot_wpm2 * 0.05
        q_dot_kwpm2 = q_dot_wpm2 * 1e-3

        # Lumped octaweb TPS thermal balance with Stefan-Boltzmann radiative cooling
        if dt > 0.0:
            t_cur = self._tps_temp_k
            rad_cooling_wpm2 = (
                cfg.tps_emissivity
                * _STEFAN_BOLTZMANN
                * max(0.0, (t_cur * t_cur) ** 2 - (ambient_temp_k * ambient_temp_k) ** 2)
            )
            net_heat_w = (q_dot_wpm2 - rad_cooling_wpm2) * self._ref_area
            self._tps_temp_k = max(
                ambient_temp_k,
                t_cur + (net_heat_w / cfg.tps_thermal_mass_j_pk) * dt,
            )

            # Progressive carbon soot deposition during Entry Burn & reentry heating
            if is_tail_first_reentry:
                heat_soot_rate = max(0.0, (q_dot_kwpm2 - 15.0) / 420.0) * 0.045
                srp_soot_rate = 0.042 * throttle if (throttle > 0.15 and mach > 1.15) else 0.0
                self._soot_index = min(
                    1.0, self._soot_index + (heat_soot_rate + srp_soot_rate) * dt
                )

        # Post-shock stagnation temperature, electron density, and Langmuir cutoff frequency f_p
        t0_k = self.stagnation_temperature_k(ambient_temp_k, mach, srp_active=srp_active)
        ne_m3 = self.shock_electron_density_m3(
            stagnation_temp_k=t0_k,
            air_density_kgpm3=air_density_kgpm3,
            mach=mach,
            is_tail_first_reentry=is_tail_first_reentry,
        )
        fp_ghz = self.plasma_frequency_ghz(ne_m3)
        plasma_blackout = fp_ghz >= cfg.blackout_plasma_freq_threshold_ghz

        # Normalized optical plasma sheath intensity [0, 1] driven by f_p & heat flux
        if not is_tail_first_reentry:
            plasma_idx = 0.0
        else:
            fp_norm = max(0.0, min(1.0, (fp_ghz - 0.25) / (2.5 * cfg.gps_l1_carrier_freq_ghz)))
            if q_dot_kwpm2 > cfg.plasma_onset_heat_flux_kwpm2:
                span = cfg.plasma_full_sheath_heat_flux_kwpm2 - cfg.plasma_onset_heat_flux_kwpm2
                q_norm = min(1.0, (q_dot_kwpm2 - cfg.plasma_onset_heat_flux_kwpm2) / span)
            else:
                q_norm = 0.0
            plasma_idx = max(fp_norm, q_norm)

        # Mach 1.0 Prandtl-Glauert transonic condensation cone in humid lower atmosphere (<18 km)
        pg_mach = math.exp(-0.5 * ((mach - 1.0) / 0.055) ** 2)
        pg_alt = math.exp(-max(0.0, altitude_m) / 7500.0) if altitude_m < 18_000.0 else 0.0
        pg_index = pg_mach * pg_alt
        if pg_index < 0.025:
            pg_index = 0.0

        return AerothermalEvaluation(
            heat_flux_kwpm2=q_dot_kwpm2,
            tps_temp_k=self._tps_temp_k,
            stagnation_temp_k=t0_k,
            electron_density_m3=ne_m3,
            plasma_frequency_ghz=fp_ghz,
            plasma_index=min(1.0, max(0.0, plasma_idx)),
            plasma_blackout=plasma_blackout,
            soot_index=self._soot_index,
            prandtl_glauert_index=min(1.0, pg_index),
        )
