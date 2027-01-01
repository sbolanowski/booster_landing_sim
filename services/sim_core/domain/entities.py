"""Core aerospace domain entities representing booster state, propulsion, plasma, and episodes."""

from __future__ import annotations

from dataclasses import dataclass, field

from sim_core.domain.enums import (
    CameraId,
    EventType,
    FlightMode,
    GridFinsDeploymentState,
    LegDeploymentState,
    ReentryPhase,
)
from sim_core.domain.exceptions import DomainValidationError
from sim_core.domain.value_objects import (
    BoosterCommand,
    PadFiducialDetection,
    Pose3D,
    RangeSafetyStatus,
    Twist3D,
    Vector3,
)


@dataclass(frozen=True)
class BoosterState:
    """Instantaneous 6-DoF kinematic state of the Falcon-class rocket booster."""

    sim_time_s: float
    pose: Pose3D
    twist: Twist3D
    agl_m: float = 0.0

    def __post_init__(self) -> None:
        """Validate simulation clock monotonicity bounds."""
        if self.sim_time_s < 0.0:
            raise DomainValidationError("sim_time_s must be non-negative.")


@dataclass(frozen=True)
class PropulsionTelemetry:
    """Instantaneous variable-mass rocket propulsion, Merlin configuration, slosh, and TVC."""

    total_mass_kg: float
    propellant_mass_kg: float
    propellant_pct: float
    com_z_from_base_m: float
    throttle: float
    thrust_kn: float
    isp_s: float
    tvc_pitch_deg: float
    tvc_yaw_deg: float
    engine_config: int = 1
    active_engines: int = 1
    engine_out_index: int | None = None
    slosh_offset_m: tuple[float, float] = (0.0, 0.0)

    def __post_init__(self) -> None:
        """Validate physical mass, engine count, and throttle bounds."""
        if self.total_mass_kg <= 0.0 or self.propellant_mass_kg < 0.0:
            raise DomainValidationError("Booster mass values must be valid and non-negative.")
        if not (0.0 <= self.propellant_pct <= 100.0):
            raise DomainValidationError("propellant_pct must be within [0, 100].")
        if not (0.0 <= self.throttle <= 1.0):
            raise DomainValidationError("throttle must be within [0, 1].")
        if self.engine_config not in (1, 3, 9):
            raise DomainValidationError("engine_config must be 1, 3, or 9.")
        if len(self.slosh_offset_m) != 2:
            raise DomainValidationError("slosh_offset_m must contain 2 elements.")


@dataclass(frozen=True)
class AeroThermalTelemetry:
    """Instantaneous atmospheric drag, wind, Mach, Sutton-Graves heat flux, soot, and plasma."""

    mach: float = 0.0
    dynamic_pressure_kpa: float = 0.0
    air_density_kgpm3: float = 1.225
    aoa_retro_deg: float = 0.0
    aero_drag_kn: float = 0.0
    heat_flux_kwpm2: float = 0.0
    tps_temp_k: float = 293.15
    plasma_index: float = 0.0
    plasma_frequency_ghz: float = 0.0
    plasma_blackout: bool = False
    g_load_axial: float = 1.0
    wind_enu_mps: tuple[float, float, float] = (0.0, 0.0, 0.0)
    wind_gust_mps: float = 0.0
    soot_index: float = 0.0
    prandtl_glauert_index: float = 0.0

    def __post_init__(self) -> None:
        """Validate non-negative aerothermal and normalized plasma/soot bounds."""
        if self.mach < 0.0 or self.dynamic_pressure_kpa < 0.0 or self.heat_flux_kwpm2 < 0.0:
            raise DomainValidationError("Mach, dynamic pressure, and heat flux must be >= 0.")
        if not (0.0 <= self.plasma_index <= 1.0):
            raise DomainValidationError("plasma_index must be within [0, 1].")
        if self.plasma_frequency_ghz < 0.0:
            raise DomainValidationError("plasma_frequency_ghz must be >= 0.")
        if not (0.0 <= self.soot_index <= 1.0):
            raise DomainValidationError("soot_index must be within [0, 1].")
        if not (0.0 <= self.prandtl_glauert_index <= 1.0):
            raise DomainValidationError("prandtl_glauert_index must be within [0, 1].")
        if len(self.wind_enu_mps) != 3:
            raise DomainValidationError("wind_enu_mps must contain 3 elements.")


@dataclass(frozen=True)
class ControlSurfacesTelemetry:
    """Instantaneous 4 Grid Fins, 6 cold-gas N2 RCS channels, and 4 Crush-Core Landing Legs."""

    grid_fins_deg: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    grid_fins_state: GridFinsDeploymentState = GridFinsDeploymentState.DEPLOYED
    grid_fins_deploy_progress: float = 1.0
    legs_state: LegDeploymentState = LegDeploymentState.LOCKED
    legs_deploy_progress: float = 1.0
    leg_contacts: tuple[bool, bool, bool, bool] = (False, False, False, False)
    rcs_thrusters: tuple[float, float, float, float, float, float] = (
        0.0,
        0.0,
        0.0,
        0.0,
        0.0,
        0.0,
    )
    leg_crush_pct: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)
    crush_core_tripped: bool = False

    def __post_init__(self) -> None:
        """Validate tuple lengths and normalized deployment/crush progress."""
        if (
            len(self.grid_fins_deg) != 4
            or len(self.leg_contacts) != 4
            or len(self.leg_crush_pct) != 4
        ):
            raise DomainValidationError(
                "grid_fins_deg, leg_contacts, and leg_crush_pct must contain 4 elements."
            )
        if len(self.rcs_thrusters) != 6:
            raise DomainValidationError("rcs_thrusters must contain 6 channel intensities.")
        if not (0.0 <= self.grid_fins_deploy_progress <= 1.0):
            raise DomainValidationError("grid_fins_deploy_progress must be within [0, 1].")
        if not (0.0 <= self.legs_deploy_progress <= 1.0):
            raise DomainValidationError("legs_deploy_progress must be within [0, 1].")


@dataclass(frozen=True)
class OceanDeckTelemetry:
    """Synchronized 6-DoF Atlantic Ocean ASDS-01 barge pose & target pad state."""

    target_pad: str = "LZ-1"
    sea_state: float = 2.4
    heave_m: float = 0.0
    roll_rad: float = 0.0
    pitch_rad: float = 0.0
    deck_z_m: float = 0.36


@dataclass(frozen=True)
class UpperStageTelemetry:
    """Full-stack Stage 2 + MVac + Split Payload Fairing + Satellite orbital state."""

    present: bool = False
    attached: bool = False
    x: float = 0.0
    y: float = 0.0
    z: float = 0.0
    qw: float = 1.0
    qx: float = 0.0
    qy: float = 0.0
    qz: float = 0.0
    mvac_throttle: float = 0.0
    fairing_sep_progress: float = 0.0
    stage2_mass_kg: float = 0.0
    payload_mass_kg: float = 0.0
    separation_dist_m: float = 0.0
    vx: float = 0.0
    vy: float = 0.0
    vz: float = 0.0
    altitude_m: float = 0.0
    g_load: float = 0.0
    propellant_pct: float = 100.0
    sat_deploy_progress: float = 0.0
    solar_deploy_progress: float = 0.0


@dataclass(frozen=True)
class ImuSample:
    """Synthetic onboard 6-axis Inertial Measurement Unit reading in Booster Body frame."""

    linear_acceleration: Vector3
    angular_velocity: Vector3


@dataclass(frozen=True)
class AvionicsBusSample:
    """28V flight-computer electrical bus & remaining LOX/RP-1 propellant warning state."""

    bus_voltage_v: float
    bus_current_a: float
    propellant_pct: float
    low_propellant_warning: bool
    critical_propellant: bool

    def __post_init__(self) -> None:
        """Validate bus voltage/current and propellant percentage ranges."""
        if self.bus_voltage_v < 0.0 or self.bus_current_a < 0.0:
            raise DomainValidationError("avionics bus voltage and current must be >= 0.")
        if not (0.0 <= self.propellant_pct <= 100.0):
            raise DomainValidationError("propellant_pct must be within [0, 100].")


@dataclass(frozen=True)
class RadarAltimeterSample:
    """Downward belly radar altimeter slant-range measurement."""

    distance_m: float
    valid: bool

    def __post_init__(self) -> None:
        """Ensure radar altimeter distance is non-negative."""
        if self.distance_m < 0.0:
            raise DomainValidationError("distance_m must be non-negative.")


@dataclass(frozen=True)
class CameraFrame:
    """Encoded camera frame captured from `interstage_cam` or `belly_cam`."""

    camera_id: CameraId
    width_px: int
    height_px: int
    jpeg_bytes: bytes
    sim_time_s: float

    def __post_init__(self) -> None:
        """Validate frame dimensions."""
        if self.width_px <= 0 or self.height_px <= 0:
            raise DomainValidationError("CameraFrame dimensions must be positive.")


@dataclass(frozen=True)
class CameraBundle:
    """Synchronized dual-camera packet (`interstage_cam` + `belly_cam`) with LZ-1 detections."""

    run_id: str
    seq: int
    sim_time_s: float
    interstage: CameraFrame
    belly: CameraFrame
    fiducial_detections: tuple[PadFiducialDetection, ...] = ()


@dataclass(frozen=True)
class LandingQuality:
    """4-leg touchdown evaluation captured when the booster touches down on LZ-1."""

    classification: str
    impact_vz_mps: float
    tilt_deg: float
    landing_error_m: float
    on_pad: bool
    legs_locked: bool
    sim_time_s: float

    def __post_init__(self) -> None:
        """Validate non-negative impact metrics."""
        if (
            self.impact_vz_mps < 0.0
            or self.tilt_deg < 0.0
            or self.landing_error_m < 0.0
            or self.sim_time_s < 0.0
        ):
            raise DomainValidationError("LandingQuality metrics must be non-negative.")


@dataclass(frozen=True)
class PerformanceMetrics:
    """Real-time health diagnostics of the decoupled 200 Hz simulation runtime."""

    sim_rtf: float = 0.0
    physics_hz: float = 0.0
    camera_fps: float = 0.0
    jpeg_quality: int = 80
    telemetry_encoding: str = "json"

    def __post_init__(self) -> None:
        """Ensure runtime diagnostics are non-negative."""
        if self.sim_rtf < 0.0 or self.physics_hz < 0.0 or self.camera_fps < 0.0:
            raise DomainValidationError("PerformanceMetrics values must be non-negative.")


@dataclass(frozen=True)
class TelemetrySnapshot:
    """Complete Flight Data Recorder snapshot emitted on each telemetry tick."""

    run_id: str
    seq: int
    sim_time_s: float
    wall_time_ms: int
    mode: FlightMode
    reentry_phase: ReentryPhase
    recording: bool
    booster: BoosterState
    propulsion: PropulsionTelemetry
    aerothermal: AeroThermalTelemetry
    surfaces: ControlSurfacesTelemetry
    imu: ImuSample
    radar_altimeter: RadarAltimeterSample
    avionics_bus: AvionicsBusSample
    command_applied: BoosterCommand
    safety: RangeSafetyStatus
    fiducial_detections: tuple[PadFiducialDetection, ...] = ()
    last_landing: LandingQuality | None = None
    performance: PerformanceMetrics = field(default_factory=PerformanceMetrics)
    ocean_deck: OceanDeckTelemetry = field(default_factory=OceanDeckTelemetry)
    upper_stage: UpperStageTelemetry | None = None


@dataclass(frozen=True)
class AuditEvent:
    """Discrete flight-data-recorder audit event persisted to `events.jsonl`."""

    sim_time_s: float
    wall_time_ms: int
    event_type: EventType
    message: str
    payload: dict[str, str | int | float | bool] = field(default_factory=dict)


@dataclass(frozen=True)
class EpisodeMetadata:
    """Immutable metadata describing a booster reentry/landing episode at startup."""

    run_id: str
    schema_version: str
    mission_name: str
    seed: int
    config_hash: str
    created_at_utc: str


@dataclass(frozen=True)
class EpisodeSummary:
    """Aggregate flight report persisted as `summary.json` when an episode closes."""

    metadata: EpisodeMetadata
    duration_s: float
    sample_count: int
    event_count: int
    max_altitude_m: float
    peak_mach: float
    max_q_kpa: float
    peak_heat_flux_kwpm2: float
    propellant_remaining_kg: float
    fts_triggered: bool
    vision_frames_with_lock: int
    landing_classification: str | None = None
    landing_impact_vz_mps: float | None = None
    landing_error_m: float | None = None
    landed_on_pad: bool | None = None
