"""Immutable typed aerospace configuration models validated at startup."""

from __future__ import annotations

from dataclasses import dataclass

from sim_core.config.constants import (
    MAX_JPEG_QUALITY,
    MIN_IMAGE_DIMENSION_PX,
    MIN_JPEG_QUALITY,
    QUADRANT_MARKER_COUNT,
    SUPPORTED_ARUCO_DICTIONARIES,
    VECTOR2_LENGTH,
    VECTOR3_LENGTH,
)


class ConfigurationError(ValueError):
    """Raised when configuration files are missing, malformed, or violate physical invariants."""


@dataclass(frozen=True)
class TimingConfig:
    """Simulation fixed-timestep, streaming cadence, and dead-man timeout settings."""

    physics_dt_s: float
    telemetry_rate_hz: float
    camera_rate_hz: float
    max_episode_duration_s: float
    command_deadman_timeout_s: float
    max_catchup_substeps: int = 4
    belly_camera_stride: int = 2

    def __post_init__(self) -> None:
        """Validate timing invariants."""
        if self.physics_dt_s <= 0.0:
            raise ConfigurationError("timing.physics_dt_s must be positive.")
        if self.telemetry_rate_hz <= 0.0 or self.camera_rate_hz <= 0.0:
            raise ConfigurationError("timing telemetry/camera rates must be positive.")
        if self.max_episode_duration_s <= 0.0:
            raise ConfigurationError("timing.max_episode_duration_s must be positive.")
        if self.command_deadman_timeout_s <= 0.0:
            raise ConfigurationError("timing.command_deadman_timeout_s must be positive.")
        if self.max_catchup_substeps < 1 or self.belly_camera_stride < 1:
            raise ConfigurationError("timing substeps and camera stride must be >= 1.")


@dataclass(frozen=True)
class TestbenchControlConfig:
    """Phase 0 manual/assisted testbench velocity, attitude, and TVC tracking gains."""

    max_horizontal_vel_mps: float
    max_vertical_vel_mps: float
    max_yaw_rate_radps: float
    default_speed_scale: float
    min_speed_scale: float
    max_speed_scale: float
    velocity_kp_xy: float
    velocity_kp_z: float
    attitude_kp_rp: float
    attitude_kd_rp: float
    yaw_rate_kp: float
    max_tilt_rad: float

    def __post_init__(self) -> None:
        """Validate testbench control envelopes."""
        if (
            self.max_horizontal_vel_mps <= 0.0
            or self.max_vertical_vel_mps <= 0.0
            or self.max_yaw_rate_radps <= 0.0
        ):
            raise ConfigurationError("testbench_control velocity/yaw limits must be positive.")
        if not (0.0 < self.min_speed_scale <= self.default_speed_scale <= self.max_speed_scale):
            raise ConfigurationError(
                "testbench_control speed scales must satisfy 0 < min <= default <= max."
            )
        if self.max_tilt_rad <= 0.0:
            raise ConfigurationError("testbench_control.max_tilt_rad must be positive.")


@dataclass(frozen=True)
class CorridorGeofenceConfig:
    """Axis-aligned world-frame range-safety flight corridor."""

    min_x_m: float
    max_x_m: float
    min_y_m: float
    max_y_m: float
    min_z_m: float
    max_z_m: float
    soft_margin_m: float

    def __post_init__(self) -> None:
        """Validate flight corridor bounds ordering."""
        if self.min_x_m >= self.max_x_m:
            raise ConfigurationError("corridor_geofence.min_x_m must be less than max_x_m.")
        if self.min_y_m >= self.max_y_m:
            raise ConfigurationError("corridor_geofence.min_y_m must be less than max_y_m.")
        if self.min_z_m >= self.max_z_m:
            raise ConfigurationError("corridor_geofence.min_z_m must be less than max_z_m.")
        if self.soft_margin_m < 0.0:
            raise ConfigurationError("corridor_geofence.soft_margin_m must be non-negative.")


@dataclass(frozen=True)
class TransportConfig:
    """WebSocket queue, frame compression, and replay pagination settings."""

    ws_client_queue_size: int
    jpeg_quality: int
    max_replay_points_per_request: int

    def __post_init__(self) -> None:
        """Validate transport limits."""
        if self.ws_client_queue_size < 1:
            raise ConfigurationError("transport.ws_client_queue_size must be at least 1.")
        if not (MIN_JPEG_QUALITY <= self.jpeg_quality <= MAX_JPEG_QUALITY):
            raise ConfigurationError(
                f"transport.jpeg_quality must be in [{MIN_JPEG_QUALITY}, {MAX_JPEG_QUALITY}]."
            )
        if self.max_replay_points_per_request < 1:
            raise ConfigurationError("transport.max_replay_points_per_request must be positive.")


@dataclass(frozen=True)
class LandingQualityConfig:
    """Booster 4-leg touchdown detection and structural impact thresholds."""

    airborne_agl_m: float = 3.5
    touchdown_agl_m: float = 0.55
    soft_landing_max_vz_mps: float = 2.20
    max_safe_tilt_deg: float = 6.0

    def __post_init__(self) -> None:
        """Validate touchdown AGL hysteresis and velocity/tilt bounds."""
        if self.touchdown_agl_m <= 0.0:
            raise ConfigurationError("landing.touchdown_agl_m must be positive.")
        if self.airborne_agl_m <= self.touchdown_agl_m:
            raise ConfigurationError("landing.airborne_agl_m must exceed touchdown_agl_m.")
        if self.soft_landing_max_vz_mps <= 0.0 or self.max_safe_tilt_deg <= 0.0:
            raise ConfigurationError("landing soft velocity and tilt limits must be positive.")


@dataclass(frozen=True)
class SimulationConfig:
    """Root configuration parsed from `configs/constants/simulation.yaml`."""

    schema_version: str
    timing: TimingConfig
    testbench_control: TestbenchControlConfig
    corridor_geofence: CorridorGeofenceConfig
    transport: TransportConfig
    landing: LandingQualityConfig


@dataclass(frozen=True)
class BoosterGeometryConfig:
    """Falcon-class first-stage booster structural dimensions in meters."""

    total_height_m: float
    fuselage_radius_m: float
    octaweb_height_m: float
    interstage_height_m: float
    nozzle_length_m: float
    nozzle_exit_radius_m: float
    com_z_dry_from_base_m: float
    com_z_wet_from_base_m: float

    def __post_init__(self) -> None:
        """Validate booster structural dimensions."""
        if self.total_height_m <= 0.0 or self.fuselage_radius_m <= 0.0:
            raise ConfigurationError("booster geometry height and radius must be positive.")
        if self.octaweb_height_m <= 0.0 or self.interstage_height_m <= 0.0:
            raise ConfigurationError("booster octaweb and interstage heights must be positive.")
        if self.nozzle_length_m <= 0.0 or self.nozzle_exit_radius_m <= 0.0:
            raise ConfigurationError("booster nozzle dimensions must be positive.")


@dataclass(frozen=True)
class BoosterMassConfig:
    """Dry/propellant mass budget and dry-to-wet principal moments of inertia."""

    dry_mass_kg: float
    max_reentry_propellant_kg: float
    testbench_propellant_kg: float
    dry_inertia_ixx_iyy_kgm2: float
    dry_inertia_izz_kgm2: float
    wet_inertia_ixx_iyy_kgm2: float
    wet_inertia_izz_kgm2: float

    def __post_init__(self) -> None:
        """Validate mass and inertia tensor invariants."""
        if self.dry_mass_kg <= 0.0:
            raise ConfigurationError("booster.mass.dry_mass_kg must be positive.")
        if self.max_reentry_propellant_kg <= 0.0 or self.testbench_propellant_kg <= 0.0:
            raise ConfigurationError("booster propellant masses must be positive.")
        if self.testbench_propellant_kg > self.max_reentry_propellant_kg:
            raise ConfigurationError(
                "testbench_propellant_kg cannot exceed max_reentry_propellant_kg."
            )
        if (
            self.dry_inertia_ixx_iyy_kgm2 <= 0.0
            or self.dry_inertia_izz_kgm2 <= 0.0
            or self.wet_inertia_ixx_iyy_kgm2 < self.dry_inertia_ixx_iyy_kgm2
        ):
            raise ConfigurationError("booster principal moments of inertia are invalid.")


@dataclass(frozen=True)
class BoosterPropulsionConfig:
    """Merlin-class gimbaled landing engine thrust, Isp, throttle floor, and TVC specs."""

    max_thrust_sl_n: float
    max_thrust_vac_n: float
    isp_sl_s: float
    isp_vac_s: float
    min_active_throttle: float
    max_throttle: float
    tvc_max_gimbal_deg: float
    tvc_servo_tau_s: float
    thrust_spool_tau_s: float
    standard_gravity_mps2: float

    def __post_init__(self) -> None:
        """Validate propulsion and TVC limits."""
        if not (0.0 < self.max_thrust_sl_n <= self.max_thrust_vac_n):
            raise ConfigurationError("max_thrust_vac_n must be >= max_thrust_sl_n > 0.")
        if not (0.0 < self.isp_sl_s <= self.isp_vac_s):
            raise ConfigurationError("isp_vac_s must be >= isp_sl_s > 0.")
        if not (0.0 < self.min_active_throttle < self.max_throttle <= 1.0):
            raise ConfigurationError("throttle bounds must satisfy 0 < min < max <= 1.")
        if self.tvc_max_gimbal_deg <= 0.0 or self.tvc_servo_tau_s <= 0.0:
            raise ConfigurationError("TVC gimbal limit and servo time constant must be positive.")


@dataclass(frozen=True)
class BoosterControlSurfacesConfig:
    """4 titanium Grid Fins, cold-gas RCS thrusters, and passive damping limits."""

    grid_fin_z_from_com_m: float
    grid_fin_span_m: float
    grid_fin_chord_m: float
    grid_fin_max_deflection_deg: float
    grid_fin_servo_tau_s: float
    rcs_max_pitch_yaw_torque_nm: float
    rcs_max_roll_torque_nm: float
    passive_linear_damping_ns_pm: float
    passive_angular_damping_nms_prad: float

    def __post_init__(self) -> None:
        """Validate grid-fin and RCS parameters."""
        if self.grid_fin_span_m <= 0.0 or self.grid_fin_chord_m <= 0.0:
            raise ConfigurationError("grid fin dimensions must be positive.")
        if self.grid_fin_max_deflection_deg <= 0.0 or self.grid_fin_servo_tau_s <= 0.0:
            raise ConfigurationError("grid fin deflection limit and tau must be positive.")


@dataclass(frozen=True)
class BoosterLandingLegsConfig:
    """4 hinged deployable carbon-fiber landing legs and compliant footpad geometry."""

    leg_count: int
    hinge_z_from_com_m: float
    hinge_radial_offset_m: float
    leg_length_m: float
    stowed_angle_from_vertical_deg: float
    deployed_angle_from_vertical_deg: float
    deploy_duration_s: float
    footpad_radius_m: float

    def __post_init__(self) -> None:
        """Validate 4-leg deployment kinematics."""
        if self.leg_count != 4:
            raise ConfigurationError("landing_legs.leg_count must be 4.")
        if self.leg_length_m <= 0.0 or self.footpad_radius_m <= 0.0:
            raise ConfigurationError("leg_length_m and footpad_radius_m must be positive.")
        if not (
            0.0
            <= self.stowed_angle_from_vertical_deg
            < self.deployed_angle_from_vertical_deg
            < 85.0
        ):
            raise ConfigurationError("leg stowed/deployed angles are out of valid range.")
        if self.deploy_duration_s <= 0.0:
            raise ConfigurationError("landing_legs.deploy_duration_s must be positive.")


@dataclass(frozen=True)
class BoosterSpawnConfig:
    """Initial spawn coordinates in World ENU meters."""

    testbench_com_z_m: float
    testbench_xy_m: tuple[float, float]

    def __post_init__(self) -> None:
        """Validate spawn coordinates."""
        if self.testbench_com_z_m <= 0.0 or len(self.testbench_xy_m) != VECTOR2_LENGTH:
            raise ConfigurationError("booster spawn coordinates are invalid.")


@dataclass(frozen=True)
class BoosterConfig:
    """Root configuration parsed from `configs/constants/booster.yaml`."""

    geometry: BoosterGeometryConfig
    mass: BoosterMassConfig
    propulsion: BoosterPropulsionConfig
    surfaces: BoosterControlSurfacesConfig
    landing_legs: BoosterLandingLegsConfig
    spawn: BoosterSpawnConfig


@dataclass(frozen=True)
class AtmosphereLayerConfig:
    """Single geopotential layer of the 1976 US Standard Atmosphere."""

    name: str
    base_geopotential_m: float
    lapse_rate_kpm: float

    def __post_init__(self) -> None:
        """Validate layer name and base geopotential altitude."""
        if not self.name:
            raise ConfigurationError("atmosphere layer name must be non-empty.")
        if self.base_geopotential_m < 0.0:
            raise ConfigurationError("atmosphere layer base_geopotential_m must be >= 0.")


_DEFAULT_US76_LAYERS: tuple[AtmosphereLayerConfig, ...] = (
    AtmosphereLayerConfig("troposphere", 0.0, -0.0065),
    AtmosphereLayerConfig("tropopause", 11000.0, 0.0),
    AtmosphereLayerConfig("stratosphere_lower", 20000.0, 0.0010),
    AtmosphereLayerConfig("stratosphere_upper", 32000.0, 0.0028),
    AtmosphereLayerConfig("stratopause", 47000.0, 0.0),
    AtmosphereLayerConfig("mesosphere_lower", 51000.0, -0.0028),
    AtmosphereLayerConfig("mesosphere_upper", 71000.0, -0.0020),
)


@dataclass(frozen=True)
class IsaReferenceConfig:
    """1976 US Standard Atmosphere reference constants and 7-layer lapse profile."""

    sea_level_pressure_pa: float
    sea_level_temperature_k: float
    sea_level_density_kgpm3: float
    scale_height_m: float
    specific_gas_constant_j_pkgk: float
    heat_capacity_ratio_gamma: float
    earth_mean_radius_m: float
    standard_gravity_mps2: float = 9.80665
    geopotential_earth_radius_m: float = 6356766.0
    sutherland_beta_kg_m_s_k05: float = 1.458e-6
    sutherland_temp_k: float = 110.4
    max_standard_altitude_m: float = 86000.0
    layers: tuple[AtmosphereLayerConfig, ...] = _DEFAULT_US76_LAYERS

    def __post_init__(self) -> None:
        """Validate atmospheric gas constants and layer monotonicity."""
        if (
            self.sea_level_pressure_pa <= 0.0
            or self.sea_level_temperature_k <= 0.0
            or self.sea_level_density_kgpm3 <= 0.0
            or self.scale_height_m <= 0.0
            or self.standard_gravity_mps2 <= 0.0
            or self.geopotential_earth_radius_m <= 0.0
            or self.max_standard_altitude_m <= 0.0
        ):
            raise ConfigurationError("ISA reference sea-level constants must be positive.")
        if not self.layers or self.layers[0].base_geopotential_m != 0.0:
            raise ConfigurationError("ISA layers must be non-empty and start at 0.0 m.")
        for idx in range(1, len(self.layers)):
            if self.layers[idx].base_geopotential_m <= self.layers[idx - 1].base_geopotential_m:
                raise ConfigurationError(
                    "ISA layer base_geopotential_m values must be strictly increasing."
                )


@dataclass(frozen=True)
class AeroCoefficientsConfig:
    """Baseline compressible drag and normal-force coefficients."""

    reference_area_m2: float
    subsonic_axial_cd: float
    transonic_peak_axial_cd: float
    supersonic_axial_cd: float
    normal_force_cn_alpha_per_rad: float

    def __post_init__(self) -> None:
        """Validate aerodynamic reference area and drag coefficients."""
        if self.reference_area_m2 <= 0.0 or self.subsonic_axial_cd <= 0.0:
            raise ConfigurationError("aerodynamics reference area and drag must be positive.")


@dataclass(frozen=True)
class AeroThermalPlasmaConfig:
    """Sutton-Graves convective heating, TPS thermal shield, and plasma blackout thresholds."""

    sutton_graves_k: float
    effective_blunt_radius_m: float
    srp_entry_burn_heat_attenuation: float
    tps_initial_temp_k: float
    tps_max_safe_temp_k: float
    tps_thermal_mass_j_pk: float
    tps_emissivity: float
    plasma_onset_heat_flux_kwpm2: float
    plasma_full_sheath_heat_flux_kwpm2: float
    gps_l1_carrier_freq_ghz: float
    blackout_plasma_freq_threshold_ghz: float
    langmuir_ghz_per_sqrt_ne: float
    ionization_prefactor_m3: float
    ionization_activation_temp_k: float
    ionization_ref_density_kgpm3: float
    ionization_density_exponent: float
    ionization_min_stagnation_temp_k: float
    ionization_onset_mach: float
    ionization_full_mach: float
    real_gas_onset_temp_k: float
    real_gas_dissociation_coeff_per_k: float
    srp_wake_stagnation_temp_factor: float

    def __post_init__(self) -> None:
        """Validate aerothermal and plasma parameters."""
        if not (0.0 < self.ionization_onset_mach < self.ionization_full_mach):
            raise ConfigurationError("ionization Mach taper must satisfy 0 < onset < full.")
        if (
            self.langmuir_ghz_per_sqrt_ne <= 0.0
            or self.ionization_prefactor_m3 <= 0.0
            or self.ionization_activation_temp_k <= 0.0
            or self.ionization_ref_density_kgpm3 <= 0.0
            or self.ionization_density_exponent <= 0.0
        ):
            raise ConfigurationError("plasma ionization constants must be positive.")
        if not (0.0 < self.srp_wake_stagnation_temp_factor <= 1.0):
            raise ConfigurationError("srp_wake_stagnation_temp_factor must be in (0, 1].")
        if self.sutton_graves_k <= 0.0 or self.effective_blunt_radius_m <= 0.0:
            raise ConfigurationError("Sutton-Graves heating parameters must be positive.")
        if not (0.0 < self.plasma_onset_heat_flux_kwpm2 < self.plasma_full_sheath_heat_flux_kwpm2):
            raise ConfigurationError("plasma heat-flux thresholds must satisfy 0 < onset < full.")


@dataclass(frozen=True)
class AtmosphereConfig:
    """Root configuration parsed from `configs/constants/atmosphere.yaml`."""

    isa: IsaReferenceConfig
    aerodynamics: AeroCoefficientsConfig
    aerothermal_plasma: AeroThermalPlasmaConfig


@dataclass(frozen=True)
class CameraSpecConfig:
    """Onboard booster camera optics, resolution, and mount geometry."""

    name: str
    width_px: int
    height_px: int
    fovy_deg: float
    mount_position_m: tuple[float, float, float]
    pitch_down_deg: float = 90.0

    def __post_init__(self) -> None:
        """Validate camera specification invariants."""
        if not self.name:
            raise ConfigurationError("camera name must be non-empty.")
        if self.width_px < MIN_IMAGE_DIMENSION_PX or self.height_px < MIN_IMAGE_DIMENSION_PX:
            raise ConfigurationError(
                f"camera dimensions must be at least {MIN_IMAGE_DIMENSION_PX}px."
            )
        if not (0.0 < self.fovy_deg < 180.0):
            raise ConfigurationError("camera fovy_deg must be within (0, 180).")
        if len(self.mount_position_m) != VECTOR3_LENGTH:
            raise ConfigurationError("camera mount_position_m must contain 3 values.")


@dataclass(frozen=True)
class PadFiducialsConfig:
    """Nested multi-scale ArUco pad fiducial dictionary and 8 unique marker IDs."""

    dictionary_name: str
    macro_marker_ids: tuple[int, ...]
    micro_marker_ids: tuple[int, ...]
    overlay_box_thickness_px: int
    overlay_font_scale: float

    @property
    def all_marker_ids(self) -> tuple[int, ...]:
        """Return all 8 macro + micro fiducial marker IDs in canonical order."""
        return self.macro_marker_ids + self.micro_marker_ids

    def __post_init__(self) -> None:
        """Validate 4 macro + 4 micro unique ArUco fiducial IDs."""
        if self.dictionary_name not in SUPPORTED_ARUCO_DICTIONARIES:
            raise ConfigurationError(
                f"Unsupported ArUco dictionary '{self.dictionary_name}'."
            )
        if len(self.macro_marker_ids) != QUADRANT_MARKER_COUNT:
            raise ConfigurationError("pad_fiducials.macro_marker_ids must contain 4 IDs.")
        if len(self.micro_marker_ids) != QUADRANT_MARKER_COUNT:
            raise ConfigurationError("pad_fiducials.micro_marker_ids must contain 4 IDs.")
        combined = self.macro_marker_ids + self.micro_marker_ids
        if len(set(combined)) != len(combined):
            raise ConfigurationError("pad_fiducials macro and micro marker IDs must all be unique.")


@dataclass(frozen=True)
class ImuSensorConfig:
    """Tactical 6-axis IMU noise model parameters."""

    noise_enabled: bool
    accel_noise_std_mps2: float
    gyro_noise_std_radps: float
    accel_bias_walk_std: float
    gyro_bias_walk_std: float


@dataclass(frozen=True)
class RadarAltimeterConfig:
    """Downward belly radar/laser altimeter specification."""

    site_name: str
    sensor_name: str
    min_range_m: float
    max_range_m: float
    noise_std_m: float

    def __post_init__(self) -> None:
        """Validate radar altimeter range bounds."""
        if self.min_range_m < 0.0 or self.max_range_m <= self.min_range_m:
            raise ConfigurationError("radar_altimeter min/max range bounds are invalid.")


@dataclass(frozen=True)
class AvionicsBusConfig:
    """28V flight-computer & hydraulic TVC electrical bus telemetry thresholds."""

    nominal_bus_voltage_v: float
    full_bus_voltage_v: float
    min_bus_voltage_v: float
    low_propellant_warning_pct: float
    critical_propellant_pct: float
    idle_bus_current_a: float
    active_tvc_current_a: float
    load_voltage_sag_v: float

    def __post_init__(self) -> None:
        """Validate 28V avionics bus and propellant warning bounds."""
        if not (
            0.0 < self.min_bus_voltage_v < self.nominal_bus_voltage_v <= self.full_bus_voltage_v
        ):
            raise ConfigurationError(
                "avionics_bus voltages must satisfy 0 < min < nominal <= full."
            )
        if not (0.0 < self.critical_propellant_pct < self.low_propellant_warning_pct < 100.0):
            raise ConfigurationError(
                "propellant warning thresholds must satisfy 0 < critical < low < 100."
            )


@dataclass(frozen=True)
class SensorsConfig:
    """Root configuration parsed from `configs/constants/sensors.yaml`."""

    interstage_camera: CameraSpecConfig
    belly_camera: CameraSpecConfig
    pad_fiducials: PadFiducialsConfig
    imu: ImuSensorConfig
    radar_altimeter: RadarAltimeterConfig
    avionics_bus: AvionicsBusConfig


@dataclass(frozen=True)
class GroundConfig:
    """Range ground-plane geometry settings."""

    half_extent_m: float
    checker_repeat: int


@dataclass(frozen=True)
class EarthMapConfig:
    """Multi-LOD georeferenced KSC, Florida, North America & 8K spherical Earth settings."""

    site_label: str
    origin_lat_deg: float
    origin_lon_deg: float
    local_extent_m: float
    local_zoom: int
    mid_extent_m: float
    mid_zoom: int
    regional_extent_m: float
    regional_zoom: int
    peninsula_extent_m: float
    peninsula_zoom: int
    continental_extent_m: float
    continental_zoom: int
    globe_zoom: int
    texture_size_px: int
    tile_url_template: str
    enable_remote_tiles: bool

    def __post_init__(self) -> None:
        """Validate geographic origin, 6-tier LOD extents, and Web Mercator zoom bounds."""
        if not (-85.0 <= self.origin_lat_deg <= 85.0):
            raise ConfigurationError("earth_map.origin_lat_deg must lie within [-85, 85].")
        if not (-180.0 <= self.origin_lon_deg <= 180.0):
            raise ConfigurationError("earth_map.origin_lon_deg must lie within [-180, 180].")
        if not (
            0.0
            < self.local_extent_m
            < self.mid_extent_m
            < self.regional_extent_m
            < self.peninsula_extent_m
            < self.continental_extent_m
        ):
            raise ConfigurationError(
                "earth_map extents must satisfy "
                "0 < local < mid < regional < peninsula < continental."
            )
        if not (
            1
            <= self.globe_zoom
            <= self.continental_zoom
            <= self.peninsula_zoom
            <= self.regional_zoom
            <= self.mid_zoom
            <= self.local_zoom
            <= 19
        ):
            raise ConfigurationError(
                "earth_map zooms must be monotonically ordered within [1, 19]."
            )
        if self.texture_size_px < MIN_IMAGE_DIMENSION_PX:
            raise ConfigurationError("earth_map.texture_size_px is too small.")


@dataclass(frozen=True)
class LandingPadConfig:
    """Circular SpaceX-style LZ-1 concrete landing pad and nested fiducial layout."""

    name: str
    radius_m: float
    thickness_m: float
    center_m: tuple[float, float, float]
    texture_size_px: int
    outer_ring_radius_ratio: float
    inner_ring_radius_ratio: float
    ring_stroke_ratio: float
    x_emblem_half_ratio: float
    macro_marker_offset_ratio: float
    macro_marker_size_ratio: float
    micro_marker_offset_ratio: float
    micro_marker_size_ratio: float
    landing_tolerance_radius_m: float

    def __post_init__(self) -> None:
        """Validate circular landing pad geometric invariants."""
        if not self.name:
            raise ConfigurationError("landing_pad.name must be non-empty.")
        if self.radius_m <= 0.0 or self.thickness_m <= 0.0:
            raise ConfigurationError("landing_pad radius_m and thickness_m must be positive.")
        if len(self.center_m) != VECTOR3_LENGTH:
            raise ConfigurationError("landing_pad.center_m must contain 3 values.")
        if self.texture_size_px < MIN_IMAGE_DIMENSION_PX:
            raise ConfigurationError("landing_pad.texture_size_px is too small.")
        if (
            self.landing_tolerance_radius_m <= 0.0
            or self.landing_tolerance_radius_m > self.radius_m
        ):
            raise ConfigurationError(
                "landing_tolerance_radius_m must be within (0, landing_pad.radius_m]."
            )


@dataclass(frozen=True)
class LandingZoneConfig:
    """Root configuration parsed from `configs/constants/landing_zone.yaml`."""

    ground: GroundConfig
    earth_map: EarthMapConfig
    landing_pad: LandingPadConfig


@dataclass(frozen=True)
class ReentryInitialStateConfig:
    """High-altitude reentry initial conditions and optional SRP Entry Burn schedule."""

    altitude_m: float
    mach: float
    flight_path_angle_deg: float
    propellant_kg: float
    grid_fins_deployed: bool
    entry_burn_start_altitude_m: float
    entry_burn_duration_s: float
    entry_burn_engine_config: int
    entry_burn_throttle: float

    def __post_init__(self) -> None:
        """Validate reentry initial conditions and SRP schedule bounds."""
        if self.altitude_m <= 0.0 or self.mach < 0.0:
            raise ConfigurationError("reentry_initial_state altitude_m > 0 and mach >= 0 required.")
        if not (-90.0 <= self.flight_path_angle_deg <= 0.0):
            raise ConfigurationError(
                "reentry_initial_state flight_path_angle_deg must be in [-90, 0]."
            )
        if self.propellant_kg < 0.0:
            raise ConfigurationError("reentry_initial_state propellant_kg must be >= 0.")
        if self.entry_burn_engine_config not in (1, 3, 9):
            raise ConfigurationError(
                "reentry_initial_state entry_burn_engine_config must be 1, 3, or 9."
            )
        if not (0.0 <= self.entry_burn_throttle <= 1.0):
            raise ConfigurationError("reentry_initial_state entry_burn_throttle must be in [0, 1].")


@dataclass(frozen=True)
class MissionPresetConfig:
    """Mission-level preset parsed from `configs/missions/*.yaml`."""

    name: str
    phase: int
    default_seed: int
    auto_record: bool
    testbench_hover_assist: bool
    initial_legs_deployed: bool
    enable_sensor_noise: bool
    reentry_initial_state: ReentryInitialStateConfig | None = None
    aero_moment_profile: str = "full"

    def __post_init__(self) -> None:
        """Validate the aerodynamic moment profile (`full` or testbench `fins_only`)."""
        if self.aero_moment_profile not in ("full", "fins_only"):
            raise ConfigurationError("mission.aero_moment_profile must be 'full' or 'fins_only'.")

    @property
    def full_aero_moments(self) -> bool:
        """Return True when the fuselage CP-CoM pitching moment is applied."""
        return self.aero_moment_profile == "full"


@dataclass(frozen=True)
class AppConfig:
    """Complete immutable BoosterLanding-Sim configuration bundle with SHA-256 hash."""

    simulation: SimulationConfig
    booster: BoosterConfig
    atmosphere: AtmosphereConfig
    sensors: SensorsConfig
    landing_zone: LandingZoneConfig
    mission: MissionPresetConfig
    config_hash: str
