"""YAML configuration loader and validator producing immutable AppConfig bundles."""

from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any

import yaml

from sim_core.config.constants import (
    ATMOSPHERE_YAML_RELPATH,
    BOOSTER_YAML_RELPATH,
    DEFAULT_CONFIG_DIR_ENV,
    DEFAULT_MISSION_CONFIG_ENV,
    DEFAULT_MISSION_RELPATH,
    LANDING_ZONE_YAML_RELPATH,
    SENSORS_YAML_RELPATH,
    SIMULATION_YAML_RELPATH,
)
from sim_core.config.models import (
    AeroCoefficientsConfig,
    AeroThermalPlasmaConfig,
    AppConfig,
    AtmosphereConfig,
    AtmosphereLayerConfig,
    AvionicsBusConfig,
    BoosterConfig,
    BoosterControlSurfacesConfig,
    BoosterGeometryConfig,
    BoosterLandingLegsConfig,
    BoosterMassConfig,
    BoosterPropulsionConfig,
    BoosterSpawnConfig,
    CameraSpecConfig,
    ConfigurationError,
    CorridorGeofenceConfig,
    EarthMapConfig,
    GroundConfig,
    ImuSensorConfig,
    IsaReferenceConfig,
    LandingPadConfig,
    LandingQualityConfig,
    LandingZoneConfig,
    MissionPresetConfig,
    PadFiducialsConfig,
    RadarAltimeterConfig,
    ReentryInitialStateConfig,
    SensorsConfig,
    SimulationConfig,
    TestbenchControlConfig,
    TimingConfig,
    TransportConfig,
)


def _read_yaml_mapping(file_path: Path) -> dict[str, Any]:
    """Read a YAML file and guarantee its root object is a mapping."""
    if not file_path.is_file():
        raise ConfigurationError(f"Configuration file not found: {file_path}")
    with file_path.open("r", encoding="utf-8") as handle:
        raw = yaml.safe_load(handle)
    if not isinstance(raw, dict):
        raise ConfigurationError(f"Configuration file must contain a YAML mapping: {file_path}")
    return raw


def _require_section(mapping: dict[str, Any], key: str, source: str) -> dict[str, Any]:
    """Extract a required nested mapping from a parsed YAML document."""
    value = mapping.get(key)
    if not isinstance(value, dict):
        raise ConfigurationError(f"Missing or invalid section '{source}.{key}'.")
    return value


def _require_field(mapping: dict[str, Any], key: str, source: str) -> Any:
    """Extract a required scalar or sequence field from a parsed YAML mapping."""
    if key not in mapping or mapping[key] is None:
        raise ConfigurationError(f"Missing required field '{source}.{key}'.")
    return mapping[key]


def _as_vec2(value: Any, source: str) -> tuple[float, float]:
    """Convert a 2-element YAML sequence into a float 2-tuple."""
    if not isinstance(value, list | tuple) or len(value) != 2:
        raise ConfigurationError(f"Field '{source}' must be a 2-element numeric sequence.")
    return (float(value[0]), float(value[1]))


def _as_vec3(value: Any, source: str) -> tuple[float, float, float]:
    """Convert a 3-element YAML sequence into a float 3-tuple."""
    if not isinstance(value, list | tuple) or len(value) != 3:
        raise ConfigurationError(f"Field '{source}' must be a 3-element numeric sequence.")
    return (float(value[0]), float(value[1]), float(value[2]))


def _parse_simulation_config(raw: dict[str, Any]) -> SimulationConfig:
    """Parse and validate `simulation.yaml` into a `SimulationConfig`."""
    timing_raw = _require_section(raw, "timing", "simulation")
    tb_raw = _require_section(raw, "testbench_control", "simulation")
    gf_raw = _require_section(raw, "corridor_geofence", "simulation")
    tr_raw = _require_section(raw, "transport", "simulation")
    ld_raw = _require_section(raw, "landing", "simulation")

    return SimulationConfig(
        schema_version=str(_require_field(raw, "schema_version", "simulation")),
        timing=TimingConfig(
            physics_dt_s=float(_require_field(timing_raw, "physics_dt_s", "timing")),
            telemetry_rate_hz=float(_require_field(timing_raw, "telemetry_rate_hz", "timing")),
            camera_rate_hz=float(_require_field(timing_raw, "camera_rate_hz", "timing")),
            max_episode_duration_s=float(
                _require_field(timing_raw, "max_episode_duration_s", "timing")
            ),
            command_deadman_timeout_s=float(
                _require_field(timing_raw, "command_deadman_timeout_s", "timing")
            ),
            max_catchup_substeps=int(
                _require_field(timing_raw, "max_catchup_substeps", "timing")
            ),
            belly_camera_stride=int(
                _require_field(timing_raw, "belly_camera_stride", "timing")
            ),
        ),
        testbench_control=TestbenchControlConfig(
            max_horizontal_vel_mps=float(
                _require_field(tb_raw, "max_horizontal_vel_mps", "testbench_control")
            ),
            max_vertical_vel_mps=float(
                _require_field(tb_raw, "max_vertical_vel_mps", "testbench_control")
            ),
            max_yaw_rate_radps=float(
                _require_field(tb_raw, "max_yaw_rate_radps", "testbench_control")
            ),
            default_speed_scale=float(
                _require_field(tb_raw, "default_speed_scale", "testbench_control")
            ),
            min_speed_scale=float(_require_field(tb_raw, "min_speed_scale", "testbench_control")),
            max_speed_scale=float(_require_field(tb_raw, "max_speed_scale", "testbench_control")),
            velocity_kp_xy=float(_require_field(tb_raw, "velocity_kp_xy", "testbench_control")),
            velocity_kp_z=float(_require_field(tb_raw, "velocity_kp_z", "testbench_control")),
            attitude_kp_rp=float(_require_field(tb_raw, "attitude_kp_rp", "testbench_control")),
            attitude_kd_rp=float(_require_field(tb_raw, "attitude_kd_rp", "testbench_control")),
            yaw_rate_kp=float(_require_field(tb_raw, "yaw_rate_kp", "testbench_control")),
            max_tilt_rad=float(_require_field(tb_raw, "max_tilt_rad", "testbench_control")),
        ),
        corridor_geofence=CorridorGeofenceConfig(
            min_x_m=float(_require_field(gf_raw, "min_x_m", "corridor_geofence")),
            max_x_m=float(_require_field(gf_raw, "max_x_m", "corridor_geofence")),
            min_y_m=float(_require_field(gf_raw, "min_y_m", "corridor_geofence")),
            max_y_m=float(_require_field(gf_raw, "max_y_m", "corridor_geofence")),
            min_z_m=float(_require_field(gf_raw, "min_z_m", "corridor_geofence")),
            max_z_m=float(_require_field(gf_raw, "max_z_m", "corridor_geofence")),
            soft_margin_m=float(_require_field(gf_raw, "soft_margin_m", "corridor_geofence")),
        ),
        transport=TransportConfig(
            ws_client_queue_size=int(
                _require_field(tr_raw, "ws_client_queue_size", "transport")
            ),
            jpeg_quality=int(_require_field(tr_raw, "jpeg_quality", "transport")),
            max_replay_points_per_request=int(
                _require_field(tr_raw, "max_replay_points_per_request", "transport")
            ),
        ),
        landing=LandingQualityConfig(
            airborne_agl_m=float(_require_field(ld_raw, "airborne_agl_m", "landing")),
            touchdown_agl_m=float(_require_field(ld_raw, "touchdown_agl_m", "landing")),
            soft_landing_max_vz_mps=float(
                _require_field(ld_raw, "soft_landing_max_vz_mps", "landing")
            ),
            max_safe_tilt_deg=float(_require_field(ld_raw, "max_safe_tilt_deg", "landing")),
        ),
    )


def _parse_booster_config(raw: dict[str, Any]) -> BoosterConfig:
    """Parse and validate `booster.yaml` into a `BoosterConfig`."""
    geom_raw = _require_section(raw, "geometry", "booster")
    mass_raw = _require_section(raw, "mass", "booster")
    prop_raw = _require_section(raw, "propulsion", "booster")
    surf_raw = _require_section(raw, "aerodynamics_surfaces", "booster")
    legs_raw = _require_section(raw, "landing_legs", "booster")
    spawn_raw = _require_section(raw, "spawn", "booster")

    return BoosterConfig(
        geometry=BoosterGeometryConfig(
            total_height_m=float(_require_field(geom_raw, "total_height_m", "booster.geometry")),
            fuselage_radius_m=float(
                _require_field(geom_raw, "fuselage_radius_m", "booster.geometry")
            ),
            octaweb_height_m=float(
                _require_field(geom_raw, "octaweb_height_m", "booster.geometry")
            ),
            interstage_height_m=float(
                _require_field(geom_raw, "interstage_height_m", "booster.geometry")
            ),
            nozzle_length_m=float(_require_field(geom_raw, "nozzle_length_m", "booster.geometry")),
            nozzle_exit_radius_m=float(
                _require_field(geom_raw, "nozzle_exit_radius_m", "booster.geometry")
            ),
            com_z_dry_from_base_m=float(
                _require_field(geom_raw, "com_z_dry_from_base_m", "booster.geometry")
            ),
            com_z_wet_from_base_m=float(
                _require_field(geom_raw, "com_z_wet_from_base_m", "booster.geometry")
            ),
        ),
        mass=BoosterMassConfig(
            dry_mass_kg=float(_require_field(mass_raw, "dry_mass_kg", "booster.mass")),
            max_reentry_propellant_kg=float(
                _require_field(mass_raw, "max_reentry_propellant_kg", "booster.mass")
            ),
            testbench_propellant_kg=float(
                _require_field(mass_raw, "testbench_propellant_kg", "booster.mass")
            ),
            dry_inertia_ixx_iyy_kgm2=float(
                _require_field(mass_raw, "dry_inertia_ixx_iyy_kgm2", "booster.mass")
            ),
            dry_inertia_izz_kgm2=float(
                _require_field(mass_raw, "dry_inertia_izz_kgm2", "booster.mass")
            ),
            wet_inertia_ixx_iyy_kgm2=float(
                _require_field(mass_raw, "wet_inertia_ixx_iyy_kgm2", "booster.mass")
            ),
            wet_inertia_izz_kgm2=float(
                _require_field(mass_raw, "wet_inertia_izz_kgm2", "booster.mass")
            ),
        ),
        propulsion=BoosterPropulsionConfig(
            max_thrust_sl_n=float(
                _require_field(prop_raw, "max_thrust_sl_n", "booster.propulsion")
            ),
            max_thrust_vac_n=float(
                _require_field(prop_raw, "max_thrust_vac_n", "booster.propulsion")
            ),
            isp_sl_s=float(_require_field(prop_raw, "isp_sl_s", "booster.propulsion")),
            isp_vac_s=float(_require_field(prop_raw, "isp_vac_s", "booster.propulsion")),
            min_active_throttle=float(
                _require_field(prop_raw, "min_active_throttle", "booster.propulsion")
            ),
            max_throttle=float(_require_field(prop_raw, "max_throttle", "booster.propulsion")),
            tvc_max_gimbal_deg=float(
                _require_field(prop_raw, "tvc_max_gimbal_deg", "booster.propulsion")
            ),
            tvc_servo_tau_s=float(
                _require_field(prop_raw, "tvc_servo_tau_s", "booster.propulsion")
            ),
            thrust_spool_tau_s=float(
                _require_field(prop_raw, "thrust_spool_tau_s", "booster.propulsion")
            ),
            standard_gravity_mps2=float(
                _require_field(prop_raw, "standard_gravity_mps2", "booster.propulsion")
            ),
        ),
        surfaces=BoosterControlSurfacesConfig(
            grid_fin_z_from_com_m=float(
                _require_field(surf_raw, "grid_fin_z_from_com_m", "booster.aerodynamics_surfaces")
            ),
            grid_fin_span_m=float(
                _require_field(surf_raw, "grid_fin_span_m", "booster.aerodynamics_surfaces")
            ),
            grid_fin_chord_m=float(
                _require_field(surf_raw, "grid_fin_chord_m", "booster.aerodynamics_surfaces")
            ),
            grid_fin_max_deflection_deg=float(
                _require_field(
                    surf_raw, "grid_fin_max_deflection_deg", "booster.aerodynamics_surfaces"
                )
            ),
            grid_fin_servo_tau_s=float(
                _require_field(surf_raw, "grid_fin_servo_tau_s", "booster.aerodynamics_surfaces")
            ),
            rcs_max_pitch_yaw_torque_nm=float(
                _require_field(
                    surf_raw, "rcs_max_pitch_yaw_torque_nm", "booster.aerodynamics_surfaces"
                )
            ),
            rcs_max_roll_torque_nm=float(
                _require_field(surf_raw, "rcs_max_roll_torque_nm", "booster.aerodynamics_surfaces")
            ),
            passive_linear_damping_ns_pm=float(
                _require_field(
                    surf_raw, "passive_linear_damping_ns_pm", "booster.aerodynamics_surfaces"
                )
            ),
            passive_angular_damping_nms_prad=float(
                _require_field(
                    surf_raw, "passive_angular_damping_nms_prad", "booster.aerodynamics_surfaces"
                )
            ),
        ),
        landing_legs=BoosterLandingLegsConfig(
            leg_count=int(_require_field(legs_raw, "leg_count", "booster.landing_legs")),
            hinge_z_from_com_m=float(
                _require_field(legs_raw, "hinge_z_from_com_m", "booster.landing_legs")
            ),
            hinge_radial_offset_m=float(
                _require_field(legs_raw, "hinge_radial_offset_m", "booster.landing_legs")
            ),
            leg_length_m=float(_require_field(legs_raw, "leg_length_m", "booster.landing_legs")),
            stowed_angle_from_vertical_deg=float(
                _require_field(legs_raw, "stowed_angle_from_vertical_deg", "booster.landing_legs")
            ),
            deployed_angle_from_vertical_deg=float(
                _require_field(legs_raw, "deployed_angle_from_vertical_deg", "booster.landing_legs")
            ),
            deploy_duration_s=float(
                _require_field(legs_raw, "deploy_duration_s", "booster.landing_legs")
            ),
            footpad_radius_m=float(
                _require_field(legs_raw, "footpad_radius_m", "booster.landing_legs")
            ),
        ),
        spawn=BoosterSpawnConfig(
            testbench_com_z_m=float(
                _require_field(spawn_raw, "testbench_com_z_m", "booster.spawn")
            ),
            testbench_xy_m=_as_vec2(
                _require_field(spawn_raw, "testbench_xy_m", "booster.spawn"),
                "booster.spawn.testbench_xy_m",
            ),
        ),
    )


def _atp_float(raw: dict[str, Any], key: str) -> float:
    """Read a required float from the `atmosphere.aerothermal_plasma` section."""
    return float(_require_field(raw, key, "atmosphere.aerothermal_plasma"))


def _parse_atmosphere_config(raw: dict[str, Any]) -> AtmosphereConfig:
    """Parse and validate `atmosphere.yaml` into an `AtmosphereConfig`."""
    isa_raw = _require_section(raw, "isa_reference", "atmosphere")
    aero_raw = _require_section(raw, "aerodynamics", "atmosphere")
    atp_raw = _require_section(raw, "aerothermal_plasma", "atmosphere")

    layers_raw = _require_field(isa_raw, "layers", "atmosphere.isa_reference")
    if not isinstance(layers_raw, list | tuple) or len(layers_raw) == 0:
        raise ConfigurationError("atmosphere.isa_reference.layers must be a non-empty list.")
    layers: list[AtmosphereLayerConfig] = []
    for idx, layer_item in enumerate(layers_raw):
        if not isinstance(layer_item, dict):
            raise ConfigurationError(
                f"atmosphere.isa_reference.layers[{idx}] must be a YAML mapping."
            )
        src = f"atmosphere.isa_reference.layers[{idx}]"
        layers.append(
            AtmosphereLayerConfig(
                name=str(_require_field(layer_item, "name", src)),
                base_geopotential_m=float(_require_field(layer_item, "base_geopotential_m", src)),
                lapse_rate_kpm=float(_require_field(layer_item, "lapse_rate_kpm", src)),
            )
        )

    return AtmosphereConfig(
        isa=IsaReferenceConfig(
            sea_level_pressure_pa=float(
                _require_field(isa_raw, "sea_level_pressure_pa", "atmosphere.isa_reference")
            ),
            sea_level_temperature_k=float(
                _require_field(isa_raw, "sea_level_temperature_k", "atmosphere.isa_reference")
            ),
            sea_level_density_kgpm3=float(
                _require_field(isa_raw, "sea_level_density_kgpm3", "atmosphere.isa_reference")
            ),
            scale_height_m=float(
                _require_field(isa_raw, "scale_height_m", "atmosphere.isa_reference")
            ),
            specific_gas_constant_j_pkgk=float(
                _require_field(isa_raw, "specific_gas_constant_j_pkgk", "atmosphere.isa_reference")
            ),
            heat_capacity_ratio_gamma=float(
                _require_field(isa_raw, "heat_capacity_ratio_gamma", "atmosphere.isa_reference")
            ),
            earth_mean_radius_m=float(
                _require_field(isa_raw, "earth_mean_radius_m", "atmosphere.isa_reference")
            ),
            standard_gravity_mps2=float(
                _require_field(isa_raw, "standard_gravity_mps2", "atmosphere.isa_reference")
            ),
            geopotential_earth_radius_m=float(
                _require_field(
                    isa_raw, "geopotential_earth_radius_m", "atmosphere.isa_reference"
                )
            ),
            sutherland_beta_kg_m_s_k05=float(
                _require_field(isa_raw, "sutherland_beta_kg_m_s_k05", "atmosphere.isa_reference")
            ),
            sutherland_temp_k=float(
                _require_field(isa_raw, "sutherland_temp_k", "atmosphere.isa_reference")
            ),
            max_standard_altitude_m=float(
                _require_field(isa_raw, "max_standard_altitude_m", "atmosphere.isa_reference")
            ),
            layers=tuple(layers),
        ),
        aerodynamics=AeroCoefficientsConfig(
            reference_area_m2=float(
                _require_field(aero_raw, "reference_area_m2", "atmosphere.aerodynamics")
            ),
            subsonic_axial_cd=float(
                _require_field(aero_raw, "subsonic_axial_cd", "atmosphere.aerodynamics")
            ),
            transonic_peak_axial_cd=float(
                _require_field(aero_raw, "transonic_peak_axial_cd", "atmosphere.aerodynamics")
            ),
            supersonic_axial_cd=float(
                _require_field(aero_raw, "supersonic_axial_cd", "atmosphere.aerodynamics")
            ),
            normal_force_cn_alpha_per_rad=float(
                _require_field(aero_raw, "normal_force_cn_alpha_per_rad", "atmosphere.aerodynamics")
            ),
        ),
        aerothermal_plasma=AeroThermalPlasmaConfig(
            sutton_graves_k=float(
                _require_field(atp_raw, "sutton_graves_k", "atmosphere.aerothermal_plasma")
            ),
            effective_blunt_radius_m=float(
                _require_field(atp_raw, "effective_blunt_radius_m", "atmosphere.aerothermal_plasma")
            ),
            srp_entry_burn_heat_attenuation=float(
                _require_field(
                    atp_raw, "srp_entry_burn_heat_attenuation", "atmosphere.aerothermal_plasma"
                )
            ),
            tps_initial_temp_k=float(
                _require_field(atp_raw, "tps_initial_temp_k", "atmosphere.aerothermal_plasma")
            ),
            tps_max_safe_temp_k=float(
                _require_field(atp_raw, "tps_max_safe_temp_k", "atmosphere.aerothermal_plasma")
            ),
            tps_thermal_mass_j_pk=float(
                _require_field(atp_raw, "tps_thermal_mass_j_pk", "atmosphere.aerothermal_plasma")
            ),
            tps_emissivity=float(
                _require_field(atp_raw, "tps_emissivity", "atmosphere.aerothermal_plasma")
            ),
            plasma_onset_heat_flux_kwpm2=float(
                _require_field(
                    atp_raw, "plasma_onset_heat_flux_kwpm2", "atmosphere.aerothermal_plasma"
                )
            ),
            plasma_full_sheath_heat_flux_kwpm2=float(
                _require_field(
                    atp_raw, "plasma_full_sheath_heat_flux_kwpm2", "atmosphere.aerothermal_plasma"
                )
            ),
            gps_l1_carrier_freq_ghz=float(
                _require_field(atp_raw, "gps_l1_carrier_freq_ghz", "atmosphere.aerothermal_plasma")
            ),
            blackout_plasma_freq_threshold_ghz=float(
                _require_field(
                    atp_raw,
                    "blackout_plasma_freq_threshold_ghz",
                    "atmosphere.aerothermal_plasma",
                )
            ),
            langmuir_ghz_per_sqrt_ne=_atp_float(atp_raw, "langmuir_ghz_per_sqrt_ne"),
            ionization_prefactor_m3=_atp_float(atp_raw, "ionization_prefactor_m3"),
            ionization_activation_temp_k=_atp_float(atp_raw, "ionization_activation_temp_k"),
            ionization_ref_density_kgpm3=_atp_float(atp_raw, "ionization_ref_density_kgpm3"),
            ionization_density_exponent=_atp_float(atp_raw, "ionization_density_exponent"),
            ionization_min_stagnation_temp_k=_atp_float(
                atp_raw, "ionization_min_stagnation_temp_k"
            ),
            ionization_onset_mach=_atp_float(atp_raw, "ionization_onset_mach"),
            ionization_full_mach=_atp_float(atp_raw, "ionization_full_mach"),
            real_gas_onset_temp_k=_atp_float(atp_raw, "real_gas_onset_temp_k"),
            real_gas_dissociation_coeff_per_k=_atp_float(
                atp_raw, "real_gas_dissociation_coeff_per_k"
            ),
            srp_wake_stagnation_temp_factor=_atp_float(
                atp_raw, "srp_wake_stagnation_temp_factor"
            ),
        ),
    )


def _parse_camera_spec(raw: dict[str, Any], source: str) -> CameraSpecConfig:
    """Parse a single onboard camera specification mapping."""
    return CameraSpecConfig(
        name=str(_require_field(raw, "name", source)),
        width_px=int(_require_field(raw, "width_px", source)),
        height_px=int(_require_field(raw, "height_px", source)),
        fovy_deg=float(_require_field(raw, "fovy_deg", source)),
        mount_position_m=_as_vec3(
            _require_field(raw, "mount_position_m", source), f"{source}.mount_position_m"
        ),
        pitch_down_deg=float(raw.get("pitch_down_deg", 90.0)),
    )


def _parse_sensors_config(raw: dict[str, Any]) -> SensorsConfig:
    """Parse and validate `sensors.yaml` into a `SensorsConfig`."""
    cameras_raw = _require_section(raw, "cameras", "sensors")
    inter_raw = _require_section(cameras_raw, "interstage", "sensors.cameras")
    belly_raw = _require_section(cameras_raw, "belly", "sensors.cameras")
    fid_raw = _require_section(raw, "pad_fiducials", "sensors")
    imu_raw = _require_section(raw, "imu", "sensors")
    rad_raw = _require_section(raw, "radar_altimeter", "sensors")
    bus_raw = _require_section(raw, "avionics_bus", "sensors")

    macro_ids = _require_field(fid_raw, "macro_marker_ids", "sensors.pad_fiducials")
    micro_ids = _require_field(fid_raw, "micro_marker_ids", "sensors.pad_fiducials")
    if not isinstance(macro_ids, list | tuple) or not isinstance(micro_ids, list | tuple):
        raise ConfigurationError("pad_fiducials marker ID lists must be integer sequences.")

    return SensorsConfig(
        interstage_camera=_parse_camera_spec(inter_raw, "sensors.cameras.interstage"),
        belly_camera=_parse_camera_spec(belly_raw, "sensors.cameras.belly"),
        pad_fiducials=PadFiducialsConfig(
            dictionary_name=str(
                _require_field(fid_raw, "dictionary_name", "sensors.pad_fiducials")
            ),
            macro_marker_ids=tuple(int(item) for item in macro_ids),
            micro_marker_ids=tuple(int(item) for item in micro_ids),
            overlay_box_thickness_px=int(
                _require_field(fid_raw, "overlay_box_thickness_px", "sensors.pad_fiducials")
            ),
            overlay_font_scale=float(
                _require_field(fid_raw, "overlay_font_scale", "sensors.pad_fiducials")
            ),
        ),
        imu=ImuSensorConfig(
            noise_enabled=bool(_require_field(imu_raw, "noise_enabled", "sensors.imu")),
            accel_noise_std_mps2=float(
                _require_field(imu_raw, "accel_noise_std_mps2", "sensors.imu")
            ),
            gyro_noise_std_radps=float(
                _require_field(imu_raw, "gyro_noise_std_radps", "sensors.imu")
            ),
            accel_bias_walk_std=float(
                _require_field(imu_raw, "accel_bias_walk_std", "sensors.imu")
            ),
            gyro_bias_walk_std=float(_require_field(imu_raw, "gyro_bias_walk_std", "sensors.imu")),
        ),
        radar_altimeter=RadarAltimeterConfig(
            site_name=str(_require_field(rad_raw, "site_name", "sensors.radar_altimeter")),
            sensor_name=str(_require_field(rad_raw, "sensor_name", "sensors.radar_altimeter")),
            min_range_m=float(_require_field(rad_raw, "min_range_m", "sensors.radar_altimeter")),
            max_range_m=float(_require_field(rad_raw, "max_range_m", "sensors.radar_altimeter")),
            noise_std_m=float(_require_field(rad_raw, "noise_std_m", "sensors.radar_altimeter")),
        ),
        avionics_bus=AvionicsBusConfig(
            nominal_bus_voltage_v=float(
                _require_field(bus_raw, "nominal_bus_voltage_v", "sensors.avionics_bus")
            ),
            full_bus_voltage_v=float(
                _require_field(bus_raw, "full_bus_voltage_v", "sensors.avionics_bus")
            ),
            min_bus_voltage_v=float(
                _require_field(bus_raw, "min_bus_voltage_v", "sensors.avionics_bus")
            ),
            low_propellant_warning_pct=float(
                _require_field(bus_raw, "low_propellant_warning_pct", "sensors.avionics_bus")
            ),
            critical_propellant_pct=float(
                _require_field(bus_raw, "critical_propellant_pct", "sensors.avionics_bus")
            ),
            idle_bus_current_a=float(
                _require_field(bus_raw, "idle_bus_current_a", "sensors.avionics_bus")
            ),
            active_tvc_current_a=float(
                _require_field(bus_raw, "active_tvc_current_a", "sensors.avionics_bus")
            ),
            load_voltage_sag_v=float(
                _require_field(bus_raw, "load_voltage_sag_v", "sensors.avionics_bus")
            ),
        ),
    )


def _parse_landing_zone_config(raw: dict[str, Any]) -> LandingZoneConfig:
    """Parse and validate `landing_zone.yaml` into a `LandingZoneConfig`."""
    ground_raw = _require_section(raw, "ground", "landing_zone")
    map_raw = _require_section(raw, "earth_map", "landing_zone")
    pad_raw = _require_section(raw, "landing_pad", "landing_zone")

    return LandingZoneConfig(
        ground=GroundConfig(
            half_extent_m=float(
                _require_field(ground_raw, "half_extent_m", "landing_zone.ground")
            ),
            checker_repeat=int(
                _require_field(ground_raw, "checker_repeat", "landing_zone.ground")
            ),
        ),
        earth_map=EarthMapConfig(
            site_label=str(_require_field(map_raw, "site_label", "landing_zone.earth_map")),
            origin_lat_deg=float(
                _require_field(map_raw, "origin_lat_deg", "landing_zone.earth_map")
            ),
            origin_lon_deg=float(
                _require_field(map_raw, "origin_lon_deg", "landing_zone.earth_map")
            ),
            local_extent_m=float(
                _require_field(map_raw, "local_extent_m", "landing_zone.earth_map")
            ),
            local_zoom=int(_require_field(map_raw, "local_zoom", "landing_zone.earth_map")),
            mid_extent_m=float(
                _require_field(map_raw, "mid_extent_m", "landing_zone.earth_map")
            ),
            mid_zoom=int(_require_field(map_raw, "mid_zoom", "landing_zone.earth_map")),
            regional_extent_m=float(
                _require_field(map_raw, "regional_extent_m", "landing_zone.earth_map")
            ),
            regional_zoom=int(_require_field(map_raw, "regional_zoom", "landing_zone.earth_map")),
            peninsula_extent_m=float(
                _require_field(map_raw, "peninsula_extent_m", "landing_zone.earth_map")
            ),
            peninsula_zoom=int(
                _require_field(map_raw, "peninsula_zoom", "landing_zone.earth_map")
            ),
            continental_extent_m=float(
                _require_field(map_raw, "continental_extent_m", "landing_zone.earth_map")
            ),
            continental_zoom=int(
                _require_field(map_raw, "continental_zoom", "landing_zone.earth_map")
            ),
            globe_zoom=int(_require_field(map_raw, "globe_zoom", "landing_zone.earth_map")),
            texture_size_px=int(
                _require_field(map_raw, "texture_size_px", "landing_zone.earth_map")
            ),
            tile_url_template=str(
                _require_field(map_raw, "tile_url_template", "landing_zone.earth_map")
            ),
            enable_remote_tiles=bool(
                _require_field(map_raw, "enable_remote_tiles", "landing_zone.earth_map")
            ),
        ),
        landing_pad=LandingPadConfig(
            name=str(_require_field(pad_raw, "name", "landing_zone.landing_pad")),
            radius_m=float(_require_field(pad_raw, "radius_m", "landing_zone.landing_pad")),
            thickness_m=float(_require_field(pad_raw, "thickness_m", "landing_zone.landing_pad")),
            center_m=_as_vec3(
                _require_field(pad_raw, "center_m", "landing_zone.landing_pad"),
                "landing_zone.landing_pad.center_m",
            ),
            texture_size_px=int(
                _require_field(pad_raw, "texture_size_px", "landing_zone.landing_pad")
            ),
            outer_ring_radius_ratio=float(
                _require_field(pad_raw, "outer_ring_radius_ratio", "landing_zone.landing_pad")
            ),
            inner_ring_radius_ratio=float(
                _require_field(pad_raw, "inner_ring_radius_ratio", "landing_zone.landing_pad")
            ),
            ring_stroke_ratio=float(
                _require_field(pad_raw, "ring_stroke_ratio", "landing_zone.landing_pad")
            ),
            x_emblem_half_ratio=float(
                _require_field(pad_raw, "x_emblem_half_ratio", "landing_zone.landing_pad")
            ),
            macro_marker_offset_ratio=float(
                _require_field(pad_raw, "macro_marker_offset_ratio", "landing_zone.landing_pad")
            ),
            macro_marker_size_ratio=float(
                _require_field(pad_raw, "macro_marker_size_ratio", "landing_zone.landing_pad")
            ),
            micro_marker_offset_ratio=float(
                _require_field(pad_raw, "micro_marker_offset_ratio", "landing_zone.landing_pad")
            ),
            micro_marker_size_ratio=float(
                _require_field(pad_raw, "micro_marker_size_ratio", "landing_zone.landing_pad")
            ),
            landing_tolerance_radius_m=float(
                _require_field(pad_raw, "landing_tolerance_radius_m", "landing_zone.landing_pad")
            ),
        ),
    )


def _parse_mission_config(raw: dict[str, Any]) -> MissionPresetConfig:
    """Parse and validate a mission YAML file into a `MissionPresetConfig`."""
    mission_raw = _require_section(raw, "mission", "mission_file")
    reentry_state: ReentryInitialStateConfig | None = None
    reentry_raw = raw.get("reentry_initial_state")
    if isinstance(reentry_raw, dict):
        reentry_state = ReentryInitialStateConfig(
            altitude_m=float(_require_field(reentry_raw, "altitude_m", "reentry_initial_state")),
            mach=float(_require_field(reentry_raw, "mach", "reentry_initial_state")),
            flight_path_angle_deg=float(
                _require_field(reentry_raw, "flight_path_angle_deg", "reentry_initial_state")
            ),
            propellant_kg=float(
                _require_field(reentry_raw, "propellant_kg", "reentry_initial_state")
            ),
            grid_fins_deployed=bool(
                _require_field(reentry_raw, "grid_fins_deployed", "reentry_initial_state")
            ),
            entry_burn_start_altitude_m=float(
                _require_field(
                    reentry_raw, "entry_burn_start_altitude_m", "reentry_initial_state"
                )
            ),
            entry_burn_duration_s=float(
                _require_field(reentry_raw, "entry_burn_duration_s", "reentry_initial_state")
            ),
            entry_burn_engine_config=int(
                _require_field(reentry_raw, "entry_burn_engine_config", "reentry_initial_state")
            ),
            entry_burn_throttle=float(
                _require_field(reentry_raw, "entry_burn_throttle", "reentry_initial_state")
            ),
        )
    return MissionPresetConfig(
        name=str(_require_field(mission_raw, "name", "mission")),
        phase=int(_require_field(mission_raw, "phase", "mission")),
        default_seed=int(_require_field(mission_raw, "default_seed", "mission")),
        auto_record=bool(_require_field(mission_raw, "auto_record", "mission")),
        testbench_hover_assist=bool(
            _require_field(mission_raw, "testbench_hover_assist", "mission")
        ),
        initial_legs_deployed=bool(
            _require_field(mission_raw, "initial_legs_deployed", "mission")
        ),
        enable_sensor_noise=bool(_require_field(mission_raw, "enable_sensor_noise", "mission")),
        reentry_initial_state=reentry_state,
        aero_moment_profile=str(mission_raw.get("aero_moment_profile", "full")),
    )


def _compute_config_hash(payloads: dict[str, dict[str, Any]]) -> str:
    """Compute a deterministic SHA-256 hex digest across all loaded YAML dictionaries."""
    canonical = json.dumps(payloads, sort_keys=True, separators=(",", ":")).encode("utf-8")
    return hashlib.sha256(canonical).hexdigest()


def resolve_default_config_dir() -> Path:
    """Resolve the configuration directory from environment or repository root."""
    env_dir = os.environ.get(DEFAULT_CONFIG_DIR_ENV)
    if env_dir:
        return Path(env_dir).resolve()
    repo_root = Path(__file__).resolve().parents[3]
    return repo_root / "configs"


def load_app_config(
    config_dir: Path | str | None = None,
    mission_relpath: str | None = None,
) -> AppConfig:
    """Load, validate, and hash the complete BoosterLanding-Sim configuration bundle."""
    base_dir = (
        Path(config_dir).resolve()
        if config_dir is not None
        else resolve_default_config_dir()
    )
    resolved_mission_rel = (
        mission_relpath
        if mission_relpath is not None
        else os.environ.get(DEFAULT_MISSION_CONFIG_ENV, DEFAULT_MISSION_RELPATH)
    )

    sim_raw = _read_yaml_mapping(base_dir / SIMULATION_YAML_RELPATH)
    booster_raw = _read_yaml_mapping(base_dir / BOOSTER_YAML_RELPATH)
    atmosphere_raw = _read_yaml_mapping(base_dir / ATMOSPHERE_YAML_RELPATH)
    sensors_raw = _read_yaml_mapping(base_dir / SENSORS_YAML_RELPATH)
    lz_raw = _read_yaml_mapping(base_dir / LANDING_ZONE_YAML_RELPATH)
    mission_raw = _read_yaml_mapping(base_dir / resolved_mission_rel)

    config_hash = _compute_config_hash(
        {
            "simulation": sim_raw,
            "booster": booster_raw,
            "atmosphere": atmosphere_raw,
            "sensors": sensors_raw,
            "landing_zone": lz_raw,
            "mission": mission_raw,
        }
    )

    return AppConfig(
        simulation=_parse_simulation_config(sim_raw),
        booster=_parse_booster_config(booster_raw),
        atmosphere=_parse_atmosphere_config(atmosphere_raw),
        sensors=_parse_sensors_config(sensors_raw),
        landing_zone=_parse_landing_zone_config(lz_raw),
        mission=_parse_mission_config(mission_raw),
        config_hash=config_hash,
    )
