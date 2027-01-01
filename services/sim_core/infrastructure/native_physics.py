"""Zero-copy ctypes bridge to the compiled C++20 parallel 6-DoF Phase 1 physics engine.

Automatically loads `native/cpp_physics/build/libbooster_cpp_physics.{dylib,so}` (macOS arm64
or Linux arm64/amd64). All C calls automatically release the Python GIL; batch rollouts execute
across all CPU cores via a persistent C++20 `std::thread` worker pool with full US-76,
C1-smooth Mach 0-7 PCHIP aerodynamics, shifting CP, dynamic CoM/inertia, and plasma f_p.
"""

from __future__ import annotations

import ctypes
import os
import sys
from pathlib import Path
from typing import Final

import numpy as np
from numpy.typing import NDArray

from sim_core.config import AppConfig

BATCH_STATE_STRIDE: Final[int] = 20
BATCH_ACTION_STRIDE: Final[int] = 6
BATCH_OBS_STRIDE: Final[int] = 8
US76_LAYER_COUNT: Final[int] = 7
_EXPECTED_ABI_VERSION: Final[int] = 2


class AeroConfigC(ctypes.Structure):
    """C-ABI v2 mirrored US-76 atmosphere, Mach 0-7 aero, propulsion, mass & plasma parameters."""

    _fields_ = [
        ("sea_level_pressure_pa", ctypes.c_double),
        ("sea_level_density_kgpm3", ctypes.c_double),
        ("scale_height_m", ctypes.c_double),
        ("sea_level_temperature_k", ctypes.c_double),
        ("heat_capacity_ratio_gamma", ctypes.c_double),
        ("specific_gas_constant_j_pkgk", ctypes.c_double),
        ("earth_mean_radius_m", ctypes.c_double),
        ("geopotential_earth_radius_m", ctypes.c_double),
        ("sutherland_beta_kg_m_s_k05", ctypes.c_double),
        ("sutherland_temp_k", ctypes.c_double),
        ("max_standard_altitude_m", ctypes.c_double),
        ("layer_base_geopot_m", ctypes.c_double * US76_LAYER_COUNT),
        ("layer_lapse_kpm", ctypes.c_double * US76_LAYER_COUNT),
        ("reference_area_m2", ctypes.c_double),
        ("subsonic_axial_cd", ctypes.c_double),
        ("transonic_peak_axial_cd", ctypes.c_double),
        ("supersonic_axial_cd", ctypes.c_double),
        ("normal_force_cn_alpha_per_rad", ctypes.c_double),
        ("total_height_m", ctypes.c_double),
        ("fuselage_radius_m", ctypes.c_double),
        ("com_z_dry_from_base_m", ctypes.c_double),
        ("com_z_wet_from_base_m", ctypes.c_double),
        ("dry_mass_kg", ctypes.c_double),
        ("max_reentry_propellant_kg", ctypes.c_double),
        ("dry_inertia_ixx_iyy_kgm2", ctypes.c_double),
        ("dry_inertia_izz_kgm2", ctypes.c_double),
        ("wet_inertia_ixx_iyy_kgm2", ctypes.c_double),
        ("wet_inertia_izz_kgm2", ctypes.c_double),
        ("max_thrust_sl_n", ctypes.c_double),
        ("max_thrust_vac_n", ctypes.c_double),
        ("isp_sl_s", ctypes.c_double),
        ("isp_vac_s", ctypes.c_double),
        ("standard_gravity_mps2", ctypes.c_double),
        ("grid_fin_span_m", ctypes.c_double),
        ("grid_fin_chord_m", ctypes.c_double),
        ("grid_fin_z_from_com_m", ctypes.c_double),
        ("sutton_graves_k", ctypes.c_double),
        ("effective_blunt_radius_m", ctypes.c_double),
        ("srp_entry_burn_heat_attenuation", ctypes.c_double),
        ("tps_emissivity", ctypes.c_double),
        ("tps_thermal_mass_j_pk", ctypes.c_double),
        ("plasma_onset_heat_flux_kwpm2", ctypes.c_double),
        ("plasma_full_sheath_heat_flux_kwpm2", ctypes.c_double),
        ("gps_l1_carrier_freq_ghz", ctypes.c_double),
        ("blackout_plasma_freq_threshold_ghz", ctypes.c_double),
        ("langmuir_ghz_per_sqrt_ne", ctypes.c_double),
        ("ionization_prefactor_m3", ctypes.c_double),
        ("ionization_activation_temp_k", ctypes.c_double),
        ("ionization_ref_density_kgpm3", ctypes.c_double),
        ("ionization_density_exponent", ctypes.c_double),
        ("ionization_min_stagnation_temp_k", ctypes.c_double),
        ("ionization_onset_mach", ctypes.c_double),
        ("ionization_full_mach", ctypes.c_double),
        ("real_gas_onset_temp_k", ctypes.c_double),
        ("real_gas_dissociation_coeff_per_k", ctypes.c_double),
        ("srp_wake_stagnation_temp_factor", ctypes.c_double),
        ("include_cp_moment", ctypes.c_int32),
    ]


class Us76SampleC(ctypes.Structure):
    """C-ABI mirrored 1976 US Standard Atmosphere sample."""

    _fields_ = [
        ("geometric_altitude_m", ctypes.c_double),
        ("geopotential_altitude_m", ctypes.c_double),
        ("temperature_k", ctypes.c_double),
        ("pressure_pa", ctypes.c_double),
        ("density_kgpm3", ctypes.c_double),
        ("dynamic_viscosity_pas", ctypes.c_double),
        ("speed_of_sound_mps", ctypes.c_double),
        ("gravity_mps2", ctypes.c_double),
        ("layer_index", ctypes.c_int32),
    ]


class AeroInputC(ctypes.Structure):
    """C-ABI mirrored instantaneous vehicle state for single-booster aero/plasma step."""

    _fields_ = [
        ("alt_m", ctypes.c_double),
        ("agl_m", ctypes.c_double),
        ("vel_x", ctypes.c_double),
        ("vel_y", ctypes.c_double),
        ("vel_z", ctypes.c_double),
        ("ang_vel_b_x", ctypes.c_double),
        ("ang_vel_b_y", ctypes.c_double),
        ("ang_vel_b_z", ctypes.c_double),
        ("wind_x", ctypes.c_double),
        ("wind_y", ctypes.c_double),
        ("wind_z", ctypes.c_double),
        ("rot_mat", ctypes.c_double * 9),
        ("grid_fins_rad", ctypes.c_double * 4),
        ("fins_progress", ctypes.c_double),
        ("com_z_from_base_m", ctypes.c_double),
        ("throttle", ctypes.c_double),
        ("filtered_thrust_n", ctypes.c_double),
        ("total_mass_kg", ctypes.c_double),
        ("tps_temp_k", ctypes.c_double),
        ("soot_index", ctypes.c_double),
        ("dt", ctypes.c_double),
    ]


class AeroOutputC(ctypes.Structure):
    """C-ABI mirrored output forces, torques, coefficients, and thermal/plasma telemetry."""

    _fields_ = [
        ("drag_w", ctypes.c_double * 3),
        ("fin_torque_b", ctypes.c_double * 3),
        ("grid_fin_only_torque_b", ctypes.c_double * 3),
        ("mach", ctypes.c_double),
        ("dynamic_pressure_kpa", ctypes.c_double),
        ("air_density_kgpm3", ctypes.c_double),
        ("aoa_retro_deg", ctypes.c_double),
        ("axial_cd", ctypes.c_double),
        ("normal_cn", ctypes.c_double),
        ("cp_z_from_base_m", ctypes.c_double),
        ("aero_drag_kn", ctypes.c_double),
        ("heat_flux_kwpm2", ctypes.c_double),
        ("tps_temp_k", ctypes.c_double),
        ("plasma_index", ctypes.c_double),
        ("plasma_frequency_ghz", ctypes.c_double),
        ("plasma_blackout", ctypes.c_int32),
        ("g_load_axial", ctypes.c_double),
        ("soot_index", ctypes.c_double),
        ("prandtl_glauert_index", ctypes.c_double),
    ]


class SloshStateC(ctypes.Structure):
    """C-ABI mirrored 2-axis propellant slosh state."""

    _fields_ = [
        ("offset_x_m", ctypes.c_double),
        ("offset_y_m", ctypes.c_double),
        ("vel_x", ctypes.c_double),
        ("vel_y", ctypes.c_double),
    ]


class OceanDeckC(ctypes.Structure):
    """C-ABI mirrored 6-DoF Atlantic ocean ASDS-01 deck kinematics."""

    _fields_ = [
        ("heave_m", ctypes.c_double),
        ("heave_vel_mps", ctypes.c_double),
        ("roll_rad", ctypes.c_double),
        ("pitch_rad", ctypes.c_double),
        ("deck_z_m", ctypes.c_double),
    ]


def _candidate_library_paths() -> list[Path]:
    ext = "dylib" if sys.platform == "darwin" else "so"
    lib_name = f"libbooster_cpp_physics.{ext}"
    candidates: list[Path] = []
    env_path = os.environ.get("BOOSTER_CPP_PHYSICS_LIB")
    if env_path:
        candidates.append(Path(env_path))
    repo_root = Path(__file__).resolve().parents[3]
    candidates.append(repo_root / "native" / "cpp_physics" / "build" / lib_name)
    candidates.append(Path("/app/native/cpp_physics/build") / lib_name)
    return candidates


def _load_native_library() -> ctypes.CDLL | None:
    for path in _candidate_library_paths():
        if not path.is_file():
            continue
        try:
            lib = ctypes.CDLL(str(path))
            lib.booster_cpp_abi_version.argtypes = []
            lib.booster_cpp_abi_version.restype = ctypes.c_int32

            if int(lib.booster_cpp_abi_version()) != _EXPECTED_ABI_VERSION:
                continue

            lib.booster_cpp_worker_threads.argtypes = []
            lib.booster_cpp_worker_threads.restype = ctypes.c_int32

            lib.booster_eval_us76.argtypes = [
                ctypes.POINTER(AeroConfigC),
                ctypes.c_double,
                ctypes.POINTER(Us76SampleC),
            ]
            lib.booster_eval_us76.restype = None

            lib.booster_eval_ocean_deck.argtypes = [
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_int32,
                ctypes.POINTER(OceanDeckC),
            ]
            lib.booster_eval_ocean_deck.restype = None

            lib.booster_step_slosh.argtypes = [
                ctypes.POINTER(SloshStateC),
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.POINTER(ctypes.c_double),
            ]
            lib.booster_step_slosh.restype = None

            lib.booster_compute_aero_plasma.argtypes = [
                ctypes.POINTER(AeroConfigC),
                ctypes.POINTER(AeroInputC),
                ctypes.POINTER(AeroOutputC),
            ]
            lib.booster_compute_aero_plasma.restype = None

            lib.booster_batch_step_6dof.argtypes = [
                ctypes.c_int32,
                ctypes.POINTER(AeroConfigC),
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_double,
                ctypes.c_int32,
                ctypes.POINTER(ctypes.c_double),
                ctypes.POINTER(ctypes.c_double),
                ctypes.POINTER(ctypes.c_double),
            ]
            lib.booster_batch_step_6dof.restype = None

            return lib
        except OSError:
            continue
    return None


_LIB: ctypes.CDLL | None = _load_native_library()


def is_cpp_physics_available() -> bool:
    """Return True when the compiled C++20 native physics library (ABI v2) is loaded."""
    return _LIB is not None


def cpp_worker_threads() -> int:
    """Return the worker thread count inside the persistent C++20 parallel thread pool."""
    if _LIB is None:
        return 0
    return int(_LIB.booster_cpp_worker_threads())


def build_aero_config_c(config: AppConfig) -> AeroConfigC:
    """Convert validated `AppConfig` aerospace parameters into a POD `AeroConfigC` struct."""
    isa = config.atmosphere.isa
    aero = config.atmosphere.aerodynamics
    atp = config.atmosphere.aerothermal_plasma
    surf = config.booster.surfaces
    geom = config.booster.geometry
    mass = config.booster.mass
    prop = config.booster.propulsion

    base_h = (ctypes.c_double * US76_LAYER_COUNT)(
        *(isa.layers[i].base_geopotential_m for i in range(US76_LAYER_COUNT))
    )
    lapse = (ctypes.c_double * US76_LAYER_COUNT)(
        *(isa.layers[i].lapse_rate_kpm for i in range(US76_LAYER_COUNT))
    )

    return AeroConfigC(
        sea_level_pressure_pa=isa.sea_level_pressure_pa,
        sea_level_density_kgpm3=isa.sea_level_density_kgpm3,
        scale_height_m=isa.scale_height_m,
        sea_level_temperature_k=isa.sea_level_temperature_k,
        heat_capacity_ratio_gamma=isa.heat_capacity_ratio_gamma,
        specific_gas_constant_j_pkgk=isa.specific_gas_constant_j_pkgk,
        earth_mean_radius_m=isa.earth_mean_radius_m,
        geopotential_earth_radius_m=isa.geopotential_earth_radius_m,
        sutherland_beta_kg_m_s_k05=isa.sutherland_beta_kg_m_s_k05,
        sutherland_temp_k=isa.sutherland_temp_k,
        max_standard_altitude_m=isa.max_standard_altitude_m,
        layer_base_geopot_m=base_h,
        layer_lapse_kpm=lapse,
        reference_area_m2=aero.reference_area_m2,
        subsonic_axial_cd=aero.subsonic_axial_cd,
        transonic_peak_axial_cd=aero.transonic_peak_axial_cd,
        supersonic_axial_cd=aero.supersonic_axial_cd,
        normal_force_cn_alpha_per_rad=aero.normal_force_cn_alpha_per_rad,
        total_height_m=geom.total_height_m,
        fuselage_radius_m=geom.fuselage_radius_m,
        com_z_dry_from_base_m=geom.com_z_dry_from_base_m,
        com_z_wet_from_base_m=geom.com_z_wet_from_base_m,
        dry_mass_kg=mass.dry_mass_kg,
        max_reentry_propellant_kg=mass.max_reentry_propellant_kg,
        dry_inertia_ixx_iyy_kgm2=mass.dry_inertia_ixx_iyy_kgm2,
        dry_inertia_izz_kgm2=mass.dry_inertia_izz_kgm2,
        wet_inertia_ixx_iyy_kgm2=mass.wet_inertia_ixx_iyy_kgm2,
        wet_inertia_izz_kgm2=mass.wet_inertia_izz_kgm2,
        max_thrust_sl_n=prop.max_thrust_sl_n,
        max_thrust_vac_n=prop.max_thrust_vac_n,
        isp_sl_s=prop.isp_sl_s,
        isp_vac_s=prop.isp_vac_s,
        standard_gravity_mps2=prop.standard_gravity_mps2,
        grid_fin_span_m=surf.grid_fin_span_m,
        grid_fin_chord_m=surf.grid_fin_chord_m,
        grid_fin_z_from_com_m=surf.grid_fin_z_from_com_m,
        sutton_graves_k=atp.sutton_graves_k,
        effective_blunt_radius_m=atp.effective_blunt_radius_m,
        srp_entry_burn_heat_attenuation=atp.srp_entry_burn_heat_attenuation,
        tps_emissivity=atp.tps_emissivity,
        tps_thermal_mass_j_pk=atp.tps_thermal_mass_j_pk,
        plasma_onset_heat_flux_kwpm2=atp.plasma_onset_heat_flux_kwpm2,
        plasma_full_sheath_heat_flux_kwpm2=atp.plasma_full_sheath_heat_flux_kwpm2,
        gps_l1_carrier_freq_ghz=atp.gps_l1_carrier_freq_ghz,
        blackout_plasma_freq_threshold_ghz=atp.blackout_plasma_freq_threshold_ghz,
        langmuir_ghz_per_sqrt_ne=atp.langmuir_ghz_per_sqrt_ne,
        ionization_prefactor_m3=atp.ionization_prefactor_m3,
        ionization_activation_temp_k=atp.ionization_activation_temp_k,
        ionization_ref_density_kgpm3=atp.ionization_ref_density_kgpm3,
        ionization_density_exponent=atp.ionization_density_exponent,
        ionization_min_stagnation_temp_k=atp.ionization_min_stagnation_temp_k,
        ionization_onset_mach=atp.ionization_onset_mach,
        ionization_full_mach=atp.ionization_full_mach,
        real_gas_onset_temp_k=atp.real_gas_onset_temp_k,
        real_gas_dissociation_coeff_per_k=atp.real_gas_dissociation_coeff_per_k,
        srp_wake_stagnation_temp_factor=atp.srp_wake_stagnation_temp_factor,
        include_cp_moment=1 if config.mission.full_aero_moments else 0,
    )


def eval_us76_cpp(config: AppConfig, geometric_altitude_m: float) -> Us76SampleC | None:
    """Evaluate 7-layer 1976 US Standard Atmosphere + inverse-square gravity in C++20."""
    if _LIB is None:
        return None
    cfg_c = build_aero_config_c(config)
    out = Us76SampleC()
    _LIB.booster_eval_us76(ctypes.byref(cfg_c), float(geometric_altitude_m), ctypes.byref(out))
    return out


def eval_ocean_deck_cpp(sim_time_s: float, sea_state: float, is_asds: bool) -> OceanDeckC | None:
    """Evaluate 6-DoF ASDS-01 ocean swell directly in C++20."""
    if _LIB is None:
        return None
    out = OceanDeckC()
    _LIB.booster_eval_ocean_deck(
        float(sim_time_s),
        float(sea_state),
        1 if is_asds else 0,
        ctypes.byref(out),
    )
    return out


class CppAeroEvaluator:
    """Pre-allocated, zero-GC C++20 evaluator for Phase 1 aero, CP shift, and plasma f_p."""

    def __init__(self, config: AppConfig) -> None:
        if _LIB is None:
            raise RuntimeError("Compiled C++20 physics library not available")
        self._lib = _LIB
        self._cfg = build_aero_config_c(config)
        self._default_com_z = float(config.booster.geometry.com_z_wet_from_base_m)
        self._inp = AeroInputC()
        self._out = AeroOutputC()

    def evaluate(
        self,
        *,
        alt_m: float,
        agl_m: float,
        vel_x: float,
        vel_y: float,
        vel_z: float,
        wind_x: float,
        wind_y: float,
        wind_z: float,
        rot_mat_flat: NDArray[np.float64],
        grid_fins_rad: list[float],
        fins_progress: float,
        throttle: float,
        filtered_thrust_n: float,
        total_mass_kg: float,
        tps_temp_k: float,
        soot_index: float,
        dt: float,
        ang_vel_b: tuple[float, float, float] = (0.0, 0.0, 0.0),
        com_z_from_base_m: float | None = None,
    ) -> AeroOutputC:
        """Compute Phase 1 US-76 aero, CN, CP shift, 4 grid fins, TPS, and plasma f_p in C++."""
        inp = self._inp
        inp.alt_m = alt_m
        inp.agl_m = agl_m
        inp.vel_x = vel_x
        inp.vel_y = vel_y
        inp.vel_z = vel_z
        inp.ang_vel_b_x = float(ang_vel_b[0])
        inp.ang_vel_b_y = float(ang_vel_b[1])
        inp.ang_vel_b_z = float(ang_vel_b[2])
        inp.wind_x = wind_x
        inp.wind_y = wind_y
        inp.wind_z = wind_z
        for i in range(9):
            inp.rot_mat[i] = float(rot_mat_flat[i])
        for i in range(4):
            inp.grid_fins_rad[i] = float(grid_fins_rad[i])
        inp.fins_progress = fins_progress
        inp.com_z_from_base_m = (
            float(com_z_from_base_m) if com_z_from_base_m is not None else self._default_com_z
        )
        inp.throttle = throttle
        inp.filtered_thrust_n = filtered_thrust_n
        inp.total_mass_kg = total_mass_kg
        inp.tps_temp_k = tps_temp_k
        inp.soot_index = soot_index
        inp.dt = dt

        self._lib.booster_compute_aero_plasma(
            ctypes.byref(self._cfg),
            ctypes.byref(inp),
            ctypes.byref(self._out),
        )
        return self._out


class ParallelBoosterEnvBatch:
    """Multi-threaded C++20 vectorized 6-DoF booster environment pool for RL & Monte Carlo.

    Steps `num_envs` (e.g. 64..1024) independent 6-DoF boosters in parallel across all CPU
    cores with zero Python GIL contention and zero-copy contiguous `float64` NumPy buffers.
    """

    def __init__(
        self,
        config: AppConfig,
        num_envs: int,
        wind_east_mps: float = 4.5,
        wind_north_mps: float = -2.0,
        wind_shear_scale: float = 1.0,
        turbulence_intensity: float = 0.35,
    ) -> None:
        if _LIB is None:
            raise RuntimeError("Compiled C++20 physics library not available; run `make build-cpp`")
        self._lib = _LIB
        self._config = config
        self._cfg = build_aero_config_c(config)
        self.num_envs = max(1, int(num_envs))
        self.dry_mass_kg = float(config.booster.mass.dry_mass_kg)
        self.max_thrust_n = float(config.booster.propulsion.max_thrust_sl_n)
        self.isp_s = float(config.booster.propulsion.isp_sl_s)
        self.com_height_m = float(config.booster.geometry.com_z_dry_from_base_m)
        self.wind_east_mps = float(wind_east_mps)
        self.wind_north_mps = float(wind_north_mps)
        self.wind_shear_scale = float(wind_shear_scale)
        self.turbulence_intensity = float(turbulence_intensity)

        self.states: NDArray[np.float64] = np.zeros(
            (self.num_envs, BATCH_STATE_STRIDE), dtype=np.float64
        )
        self.obs: NDArray[np.float64] = np.zeros(
            (self.num_envs, BATCH_OBS_STRIDE), dtype=np.float64
        )
        self.reset_all()

    def reset_all(
        self,
        *,
        altitude_m: float = 1500.0,
        offset_east_m: float = 350.0,
        vx_mps: float = -25.0,
        vz_mps: float = -55.0,
        propellant_kg: float | None = None,
        spread_m: float = 0.0,
        seed: int = 42,
    ) -> NDArray[np.float64]:
        """Reset all `num_envs` boosters to a coherent (or randomized) approach distribution."""
        rng = np.random.default_rng(seed)
        self.states.fill(0.0)
        self.obs.fill(0.0)
        prop0 = (
            float(propellant_kg)
            if propellant_kg is not None
            else float(self._config.booster.mass.testbench_propellant_kg)
        )
        self.states[:, 0] = offset_east_m + (
            rng.uniform(-spread_m, spread_m, self.num_envs) if spread_m > 0.0 else 0.0
        )
        self.states[:, 1] = (
            rng.uniform(-spread_m, spread_m, self.num_envs) if spread_m > 0.0 else 0.0
        )
        self.states[:, 2] = self.com_height_m + altitude_m
        self.states[:, 3] = vx_mps
        self.states[:, 5] = vz_mps
        self.states[:, 6] = 1.0  # identity quaternion qw=1 (vertical upright)
        self.states[:, 13] = prop0
        self.states[:, 14] = float(
            self._config.atmosphere.aerothermal_plasma.tps_initial_temp_k
        )
        return self.states

    def step(
        self,
        actions: NDArray[np.float64],
        *,
        dt: float = 0.005,
        substeps: int = 4,
    ) -> tuple[NDArray[np.float64], NDArray[np.float64]]:
        """Advance all `num_envs` boosters in parallel across C++20 worker threads."""
        act_c = np.ascontiguousarray(actions, dtype=np.float64)
        if act_c.shape != (self.num_envs, BATCH_ACTION_STRIDE):
            raise ValueError(
                f"Expected actions shape {(self.num_envs, BATCH_ACTION_STRIDE)}, got {act_c.shape}"
            )
        st_ptr = self.states.ctypes.data_as(ctypes.POINTER(ctypes.c_double))
        act_ptr = act_c.ctypes.data_as(ctypes.POINTER(ctypes.c_double))
        obs_ptr = self.obs.ctypes.data_as(ctypes.POINTER(ctypes.c_double))

        self._lib.booster_batch_step_6dof(
            self.num_envs,
            ctypes.byref(self._cfg),
            self.dry_mass_kg,
            self.max_thrust_n,
            self.isp_s,
            self.com_height_m,
            self.wind_east_mps,
            self.wind_north_mps,
            self.wind_shear_scale,
            self.turbulence_intensity,
            float(dt),
            max(1, int(substeps)),
            st_ptr,
            act_ptr,
            obs_ptr,
        )
        return self.states, self.obs
