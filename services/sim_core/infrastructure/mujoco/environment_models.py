"""High-fidelity aerospace environment & structural dynamics models for MuJoCo simulation.

Implements:
1. 3D altitude-layered wind shear (0-15 km jet stream) + MIL-F-8785C Dryden turbulence & gusts.
2. Synchronized 6-DoF Atlantic Ocean wave motion (heave, pitch, roll) for ASDS-01 droneship.
3. 2-axis damped propellant sloshing (LOX/RP-1 internal CoM shift & slosh torque).
4. Elastic landing-leg strut + irreversible aluminum honeycomb crush-core impact absorption.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Final

import numpy as np

ASDS_OCISLY_CENTER_X_M: Final[float] = 120_000.0
ASDS_OCISLY_CENTER_Y_M: Final[float] = 0.0
BASE_PAD_DECK_Z_M: Final[float] = 0.36
CRUSH_CORE_THRESHOLD_VZ_MPS: Final[float] = 2.2
_CRUSH_CORE_FULL_EXCESS_VZ_MPS: Final[float] = 4.3


@dataclass
class EnvironmentSettings:
    """Runtime-configurable wind shear, Dryden turbulence, Atlantic sea state, and target pad."""

    wind_east_mps: float = 4.5
    wind_north_mps: float = -2.0
    wind_shear_scale: float = 1.0
    turbulence_intensity: float = 0.35
    sea_state: float = 2.4
    target_pad: str = "LZ-1"

    def clamped(self) -> EnvironmentSettings:
        """Return a physically bounded copy of the environment settings."""
        pad = "ASDS-01" if self.target_pad.upper() == "ASDS-01" else "LZ-1"
        return EnvironmentSettings(
            wind_east_mps=max(-45.0, min(45.0, float(self.wind_east_mps))),
            wind_north_mps=max(-45.0, min(45.0, float(self.wind_north_mps))),
            wind_shear_scale=max(0.0, min(2.5, float(self.wind_shear_scale))),
            turbulence_intensity=max(0.0, min(1.0, float(self.turbulence_intensity))),
            sea_state=max(0.0, min(5.0, float(self.sea_state))),
            target_pad=pad,
        )


@dataclass(frozen=True)
class OceanDeckState:
    """Synchronized 6-DoF Atlantic ocean platform pose shared between MuJoCo and Three.js."""

    target_pad: str = "LZ-1"
    sea_state: float = 2.4
    heave_m: float = 0.0
    heave_vel_mps: float = 0.0
    roll_rad: float = 0.0
    pitch_rad: float = 0.0
    deck_z_m: float = BASE_PAD_DECK_Z_M


def evaluate_asds_ocean_deck(
    sim_time_s: float,
    sea_state: float,
    target_pad: str = "LZ-1",
) -> OceanDeckState:
    """Evaluate deterministic multi-spectral Atlantic swell motion for ASDS-01.

    Uses irrational wave frequencies matching the frontend GLSL Atlantic Ocean shader
    so MuJoCo contact physics and the 3D ASDS-01 hull remain synchronized 1-to-1.
    """
    ss = max(0.0, min(5.0, float(sea_state)))
    t = max(0.0, float(sim_time_s))

    # Significant heave amplitude (~0.67 m at sea_state=2.4, up to ~1.4 m at sea_state=5)
    heave_amp = 0.28 * ss
    # Multi-component Atlantic swell spectrum (heave + analytical derivative)
    w1, w2, w3 = 0.67, 1.09, 1.63
    heave_m = heave_amp * (
        0.58 * math.sin(w1 * t + 0.35)
        + 0.29 * math.sin(w2 * t + 1.85)
        + 0.13 * math.sin(w3 * t + 4.10)
    )
    heave_vel_mps = heave_amp * (
        0.58 * w1 * math.cos(w1 * t + 0.35)
        + 0.29 * w2 * math.cos(w2 * t + 1.85)
        + 0.13 * w3 * math.cos(w3 * t + 4.10)
    )

    # Beam-sea roll (±2.6 deg at ss=2.4) & head-sea pitch (±1.8 deg at ss=2.4)
    roll_amp_rad = math.radians(1.10 * ss)
    pitch_amp_rad = math.radians(0.75 * ss)
    roll_rad = roll_amp_rad * (
        0.65 * math.sin(0.79 * t + 0.90) + 0.35 * math.sin(1.31 * t + 2.40)
    )
    pitch_rad = pitch_amp_rad * (
        0.62 * math.sin(0.61 * t + 1.45) + 0.38 * math.sin(1.17 * t + 3.25)
    )

    pad_norm = "ASDS-01" if target_pad.upper() == "ASDS-01" else "LZ-1"
    deck_z_m = BASE_PAD_DECK_Z_M + (heave_m if pad_norm == "ASDS-01" else 0.0)

    return OceanDeckState(
        target_pad=pad_norm,
        sea_state=round(ss, 2),
        heave_m=round(heave_m, 4),
        heave_vel_mps=round(heave_vel_mps, 4),
        roll_rad=round(roll_rad, 5),
        pitch_rad=round(pitch_rad, 5),
        deck_z_m=round(deck_z_m, 4),
    )


class DrydenWindModel:
    """Altitude-layered wind shear (0-15 km) + MIL-F-8785C Dryden 3D turbulence & approach gusts."""

    def __init__(self, seed: int = 42) -> None:
        """Initialize deterministic turbulence filter state."""
        self._rng = np.random.default_rng(seed)
        self._u_turb = 0.0
        self._v_turb = 0.0
        self._w_turb = 0.0
        self._gust_timer_s = 0.0
        self._gust_vec = (0.0, 0.0, 0.0)

    def reset(self, seed: int) -> None:
        """Reset colored-noise filter states and deterministic PRNG."""
        self._rng = np.random.default_rng(seed + 101)
        self._u_turb = 0.0
        self._v_turb = 0.0
        self._w_turb = 0.0
        self._gust_timer_s = 0.0
        self._gust_vec = (0.0, 0.0, 0.0)

    def step(
        self,
        alt_m: float,
        airspeed_mps: float,
        dt: float,
        settings: EnvironmentSettings,
    ) -> tuple[tuple[float, float, float], float]:
        """Advance Dryden turbulence & wind shear by `dt`, returning `(wind_enu_mps, gust_mps)`."""
        z = max(0.0, alt_m)
        if z > 42_000.0:
            # Negligible atmospheric wind above stratopause
            decay = math.exp(-(z - 42_000.0) / 8000.0)
            self._u_turb *= 0.95
            self._v_turb *= 0.95
            self._w_turb *= 0.95
            return (
                settings.wind_east_mps * decay * 0.05,
                settings.wind_north_mps * decay * 0.05,
                0.0,
            ), 0.0

        # 1. Surface boundary layer + 0-15 km Cape Canaveral subtropical jet stream wind shear
        boundary_factor = 0.72 + 0.55 * min(1.0, (z / 1200.0) ** 0.38)
        high_alt_taper = 1.0 if z <= 16_000.0 else math.exp(-(z - 16_000.0) / 6500.0)
        jet_gauss = math.exp(-0.5 * ((z - 10_500.0) / 3100.0) ** 2)
        shear_e = settings.wind_shear_scale * 22.0 * jet_gauss
        shear_n = settings.wind_shear_scale * 6.5 * math.sin(z / 4200.0) * jet_gauss

        mean_e = (settings.wind_east_mps * boundary_factor + shear_e) * high_alt_taper
        mean_n = (settings.wind_north_mps * boundary_factor + shear_n) * high_alt_taper

        # 2. MIL-F-8785C Dryden continuous colored turbulence filters
        turb = settings.turbulence_intensity * high_alt_taper
        if turb > 1e-4 and dt > 0.0:
            v_ref = max(12.0, min(350.0, airspeed_mps))
            # Altitude-dependent turbulence scale lengths (m)
            z_clamped = max(15.0, min(6000.0, z))
            l_u = max(45.0, min(533.0, z_clamped / ((0.177 + 0.000823 * z_clamped) ** 1.2)))
            l_w = max(20.0, min(533.0, z_clamped))

            # Sigma scales smoothly with turbulence intensity & jet shear
            sigma_h = turb * (3.2 + 4.5 * jet_gauss)
            sigma_w = sigma_h * 0.55

            tau_u = max(0.25, l_u / v_ref)
            tau_w = max(0.18, l_w / v_ref)
            alpha_u = min(1.0, dt / tau_u)
            alpha_w = min(1.0, dt / tau_w)

            noise = self._rng.standard_normal(3)
            self._u_turb += alpha_u * (-self._u_turb) + sigma_h * math.sqrt(2.0 * alpha_u) * float(
                noise[0]
            )
            self._v_turb += alpha_u * (-self._v_turb) + sigma_h * math.sqrt(2.0 * alpha_u) * float(
                noise[1]
            )
            self._w_turb += alpha_w * (-self._w_turb) + sigma_w * math.sqrt(2.0 * alpha_w) * float(
                noise[2]
            )

            # 3. Approach-layer discrete gusts (0 - 2.5 km AGL) forcing TVC & Grid Fin corrections
            if z < 2500.0:
                self._gust_timer_s -= dt
                if self._gust_timer_s <= 0.0:
                    self._gust_timer_s = float(self._rng.uniform(2.2, 5.8))
                    g_amp = turb * float(self._rng.uniform(1.8, 6.5))
                    g_ang = float(self._rng.uniform(0.0, 2.0 * math.pi))
                    self._gust_vec = (
                        g_amp * math.cos(g_ang),
                        g_amp * math.sin(g_ang),
                        turb * float(self._rng.uniform(-1.2, 1.2)),
                    )
            else:
                self._gust_vec = (
                    self._gust_vec[0] * 0.96,
                    self._gust_vec[1] * 0.96,
                    self._gust_vec[2] * 0.96,
                )
        else:
            self._u_turb *= 0.9
            self._v_turb *= 0.9
            self._w_turb *= 0.9
            self._gust_vec = (0.0, 0.0, 0.0)

        gust_e = self._u_turb + self._gust_vec[0]
        gust_n = self._v_turb + self._gust_vec[1]
        gust_z = self._w_turb + self._gust_vec[2]
        gust_mag = math.hypot(gust_e, gust_n, gust_z)

        return (mean_e + gust_e, mean_n + gust_n, gust_z), gust_mag


class FuelSloshModel:
    """2-axis damped harmonic pendulum approximating LOX/RP-1 internal propellant sloshing."""

    _OMEGA_N: Final[float] = 2.15
    _ZETA: Final[float] = 0.24
    _MAX_OFFSET_M: Final[float] = 0.42
    _SLOSH_LEVER_Z_M: Final[float] = -4.2

    def __init__(self) -> None:
        """Initialize zero slosh displacement and velocity."""
        self.offset_x_m: float = 0.0
        self.offset_y_m: float = 0.0
        self._vel_x: float = 0.0
        self._vel_y: float = 0.0

    def reset(self) -> None:
        """Reset slosh state to calm equilibrium."""
        self.offset_x_m = 0.0
        self.offset_y_m = 0.0
        self._vel_x = 0.0
        self._vel_y = 0.0

    def step(
        self,
        lat_accel_b_x: float,
        lat_accel_b_y: float,
        propellant_kg: float,
        max_propellant_kg: float,
        dt: float,
    ) -> tuple[tuple[float, float], tuple[float, float, float]]:
        """Step slosh dynamics; returns `(slosh_offset_xy_m, body_torque_xyz_nm)`."""
        if propellant_kg <= 50.0 or max_propellant_kg <= 1.0 or dt <= 0.0:
            self.offset_x_m *= 0.9
            self.offset_y_m *= 0.9
            return (self.offset_x_m, self.offset_y_m), (0.0, 0.0, 0.0)

        fill_frac = max(0.0, min(1.0, propellant_kg / max_propellant_kg))
        # Slosh mobility peaks near half-full tanks and vanishes when completely full or dry
        slosh_activity = 4.0 * fill_frac * (1.0 - fill_frac)
        slosh_mass_kg = propellant_kg * 0.28 * slosh_activity

        wn2 = self._OMEGA_N * self._OMEGA_N
        damp = 2.0 * self._ZETA * self._OMEGA_N
        # Clamp excitation acceleration for numerical stability during hard impacts
        ex_x = max(-25.0, min(25.0, lat_accel_b_x))
        ex_y = max(-25.0, min(25.0, lat_accel_b_y))

        ax = -ex_x - damp * self._vel_x - wn2 * self.offset_x_m
        ay = -ex_y - damp * self._vel_y - wn2 * self.offset_y_m

        self._vel_x += ax * dt
        self._vel_y += ay * dt
        self.offset_x_m = max(
            -self._MAX_OFFSET_M, min(self._MAX_OFFSET_M, self.offset_x_m + self._vel_x * dt)
        )
        self.offset_y_m = max(
            -self._MAX_OFFSET_M, min(self._MAX_OFFSET_M, self.offset_y_m + self._vel_y * dt)
        )

        # Lateral slosh restoring force F_s = m_s * (wn^2 * x + damp * vx) acts at tank lever arm
        fx_slosh = slosh_mass_kg * (wn2 * self.offset_x_m + damp * self._vel_x)
        fy_slosh = slosh_mass_kg * (wn2 * self.offset_y_m + damp * self._vel_y)

        # Torque = r x F where r = (0, 0, z_lever) -> tau_x = -z_lever * fy, tau_y = +z_lever * fx
        tau_roll_b = -self._SLOSH_LEVER_Z_M * fy_slosh
        tau_pitch_b = self._SLOSH_LEVER_Z_M * fx_slosh
        return (
            round(self.offset_x_m, 4),
            round(self.offset_y_m, 4),
        ), (tau_roll_b, tau_pitch_b, 0.0)


class CrushCoreLegModel:
    """4-leg elastic shock absorber + irreversible aluminum honeycomb crush-core cartridges."""

    def __init__(self) -> None:
        """Initialize pristine uncrushed landing-leg honeycomb cores."""
        self._crush_pct: list[float] = [0.0, 0.0, 0.0, 0.0]
        self._tripped: bool = False

    def reset(self) -> None:
        """Install fresh uncrushed honeycomb cartridges on simulation reset."""
        self._crush_pct = [0.0, 0.0, 0.0, 0.0]
        self._tripped = False

    @property
    def crush_pct(self) -> tuple[float, float, float, float]:
        """Return per-leg permanent crush-core compression fraction `[0..1]`."""
        return (
            round(self._crush_pct[0], 3),
            round(self._crush_pct[1], 3),
            round(self._crush_pct[2], 3),
            round(self._crush_pct[3], 3),
        )

    @property
    def tripped(self) -> bool:
        """Return True if any leg exceeded `v_z > 2.2 m/s` and permanently crushed its core."""
        return self._tripped

    def evaluate_contact(
        self,
        leg_contacts: tuple[bool, bool, bool, bool],
        rel_downward_vz_mps: float,
        legs_locked: bool,
    ) -> float:
        """Update irreversible crush-core stroke and return vertical plastic damping force (N)."""
        if not legs_locked or rel_downward_vz_mps <= CRUSH_CORE_THRESHOLD_VZ_MPS:
            return 0.0

        excess_vz = rel_downward_vz_mps - CRUSH_CORE_THRESHOLD_VZ_MPS
        target_crush = max(0.0, min(1.0, excess_vz / _CRUSH_CORE_FULL_EXCESS_VZ_MPS))
        plastic_force_n = 0.0
        for idx, touching in enumerate(leg_contacts):
            if touching:
                if target_crush > self._crush_pct[idx]:
                    self._crush_pct[idx] = target_crush
                    self._tripped = True
                # Honeycomb plastic energy dissipation resists rebound
                remaining_stroke = max(0.15, 1.0 - self._crush_pct[idx])
                plastic_force_n += 78_000.0 * excess_vz * remaining_stroke

        return min(650_000.0, plastic_force_n)
