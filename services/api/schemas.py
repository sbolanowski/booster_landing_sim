"""Pydantic v2 aerospace API contracts serving as single source of truth for the web cockpit."""

from __future__ import annotations

from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    """Gateway liveness and operating mode response."""

    status: str
    service: str
    sim_mode: str
    sim_core_reachable: bool
    mission_name: str
    config_hash: str


class BoosterCommandRequest(BaseModel):
    """Booster testbench / guidance throttle, divert, and yaw-rate command request."""

    vx_mps: float = Field(default=0.0, description="Downrange (+X_B) velocity setpoint in m/s.")
    vy_mps: float = Field(default=0.0, description="Crossrange (+Y_B) velocity setpoint in m/s.")
    vz_mps: float = Field(default=0.0, description="Vertical (+Z_W) climb-assist rate in m/s.")
    yaw_rate_radps: float = Field(default=0.0, description="Axial yaw/roll rate in rad/s.")
    throttle_cmd: float = Field(
        default=0.0,
        ge=0.0,
        le=1.0,
        description="Direct Merlin 1D main-engine throttle fraction [0.0, 1.0].",
    )


class ResetRequest(BaseModel):
    """Episode reset request with optional deterministic RNG seed."""

    seed: int | None = Field(default=None, ge=0, description="Optional deterministic integer seed.")
    record_episode: bool = Field(
        default=False,
        description="Automatically start Flight Data Recorder immediately after reset.",
    )


class RecordingRequest(BaseModel):
    """Request payload to start or finalize Flight Data Recorder persistence."""

    enabled: bool = Field(description="True to start recording, False to finalize and save.")


class ArmRequest(BaseModel):
    """Request payload to arm or disarm Merlin propulsion & TVC hydraulics."""

    armed: bool = Field(description="True to unlock Merlin propulsion and TVC control.")


class LegsRequest(BaseModel):
    """Request payload to deploy or stow the 4 shock-absorbing landing legs."""

    deployed: bool = Field(description="True to deploy and lock legs, False to stow upward.")


class GridFinsRequest(BaseModel):
    """Request payload to unfold or stow flat the 4 titanium aerodynamic grid fins."""

    deployed: bool = Field(description="True to unfold grid fins 90 deg, False to stow flat.")


class OverrideRequest(BaseModel):
    """Request payload to enable unlimited 360-deg attitude override or restore 20-deg limit."""

    enabled: bool = Field(description="True to bypass 20-deg tilt limit, False for SAS limit.")


class SasModeRequest(BaseModel):
    """Request payload to select a KSP-style NavBall SAS attitude hold mode."""

    mode: str = Field(
        default="STABILITY",
        description=(
            "Target vector hold mode: STABILITY, PROGRADE, RETROGRADE, NORMAL, "
            "ANTINORMAL, RADIAL_OUT, RADIAL_IN, or TARGET_PAD."
        ),
    )


class SpawnRequest(BaseModel):
    """Request payload to place the live booster into an airborne approach state."""

    x_m: float = 500.0
    y_m: float = 0.0
    z_m: float = 1024.68
    vx_mps: float = -28.0
    vy_mps: float = 0.0
    vz_mps: float = -40.0
    pitch_deg: float = 8.0
    legs_deployed: bool = False
    armed: bool = True
    propellant_kg: float | None = None


class PoseSchema(BaseModel):
    """6-DoF World ENU booster pose including height above LZ-1 (`agl_m`) and quaternion."""

    x: float
    y: float
    z: float
    agl_m: float
    roll: float
    pitch: float
    yaw: float
    qw: float = 1.0
    qx: float = 0.0
    qy: float = 0.0
    qz: float = 0.0


class VelocitySchema(BaseModel):
    """6-DoF velocity twist schema."""

    vx: float
    vy: float
    vz: float
    wx: float
    wy: float
    wz: float


class PropulsionSchema(BaseModel):
    """Instantaneous variable-mass propulsion, Merlin throttle/thrust, and 2-axis TVC gimbal."""

    total_mass_kg: float
    propellant_mass_kg: float
    propellant_pct: float
    com_z_from_base_m: float
    throttle: float
    thrust_kn: float
    isp_s: float
    tvc_pitch_deg: float
    tvc_yaw_deg: float


class AeroThermalSchema(BaseModel):
    """Instantaneous Mach, dynamic pressure `q`, Sutton-Graves heating, and plasma sheath."""

    mach: float
    dynamic_pressure_kpa: float
    air_density_kgpm3: float
    aoa_retro_deg: float
    aero_drag_kn: float
    heat_flux_kwpm2: float
    tps_temp_k: float
    plasma_index: float
    plasma_blackout: bool
    g_load_axial: float


class ControlSurfacesSchema(BaseModel):
    """Instantaneous 4 Grid-Fin deflections/deployment and 4 Landing-Leg states."""

    grid_fins_deg: list[float]
    grid_fins_state: str = "DEPLOYED"
    grid_fins_deploy_progress: float = 1.0
    legs_state: str
    legs_deploy_progress: float
    leg_contacts: list[bool]


class ImuSchema(BaseModel):
    """Body-frame 6-axis IMU reading schema."""

    ax: float
    ay: float
    az: float
    gx: float
    gy: float
    gz: float


class RadarAltimeterSchema(BaseModel):
    """Downward belly radar altimeter reading schema."""

    distance_m: float
    valid: bool


class RangeSafetySchema(BaseModel):
    """Active range-safety and Flight Termination System (FTS) flags."""

    fts_active: bool
    corridor_clamped: bool
    deadman_expired: bool
    propellant_depleted: bool
    propulsion_armed: bool
    attitude_override: bool = False
    sas_mode: str = "STABILITY"


class AvionicsBusSchema(BaseModel):
    """28V flight-computer bus and LOX/RP-1 propellant warning telemetry."""

    bus_voltage_v: float
    bus_current_a: float
    propellant_pct: float
    low_propellant_warning: bool
    critical_propellant: bool


class PadFiducialSchema(BaseModel):
    """Summary of one detected macro or micro LZ-1 fiducial marker in `belly_cam`."""

    marker_id: int
    tier: str
    center_px: tuple[float, float]
    corners_px: list[tuple[float, float]] = Field(default_factory=list)
    corner_count: int


class LandingQualitySchema(BaseModel):
    """4-leg touchdown quality evaluation metrics on LZ-1."""

    classification: str
    impact_vz_mps: float
    tilt_deg: float
    landing_error_m: float
    on_pad: bool
    legs_locked: bool
    sim_time_s: float


class PerformanceSchema(BaseModel):
    """Simulator real-time health diagnostics (RTF, physics Hz, camera FPS)."""

    sim_rtf: float = 0.0
    physics_hz: float = 0.0
    camera_fps: float = 0.0


class TelemetryFrameSchema(BaseModel):
    """Booster Flight Data Recorder telemetry WebSocket payload schema."""

    run_id: str
    seq: int
    sim_time_s: float
    wall_time_ms: int
    mode: str
    reentry_phase: str
    recording: bool
    pose: PoseSchema
    velocity: VelocitySchema
    propulsion: PropulsionSchema
    aerothermal: AeroThermalSchema
    surfaces: ControlSurfacesSchema
    imu: ImuSchema
    radar_altimeter: RadarAltimeterSchema
    avionics_bus: AvionicsBusSchema
    command_applied: BoosterCommandRequest
    safety: RangeSafetySchema
    last_landing: LandingQualitySchema | None = None
    performance: PerformanceSchema = Field(default_factory=PerformanceSchema)
    fiducials: list[PadFiducialSchema]


class CameraFrameSchema(BaseModel):
    """Single base64-encoded JPEG camera frame (`interstage` or `belly`)."""

    camera_id: str
    width_px: int
    height_px: int
    jpeg_b64: str


class CameraBundleSchema(BaseModel):
    """Synchronized dual-camera (`interstage_cam` + `belly_cam`) WebSocket payload."""

    run_id: str
    seq: int
    sim_time_s: float
    interstage: CameraFrameSchema
    belly: CameraFrameSchema
    fiducials: list[PadFiducialSchema]


class EpisodeSummarySchema(BaseModel):
    """Recorded booster flight metadata and aggregate aerospace metrics."""

    run_id: str
    schema_version: str
    mission_name: str
    seed: int
    config_hash: str
    created_at_utc: str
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


class AuditEventSchema(BaseModel):
    """Discrete flight audit event persisted in `events.jsonl`."""

    sim_time_s: float
    wall_time_ms: int
    event_type: str
    message: str
    payload: dict[str, str | int | float | bool]


class EpisodeDetailResponse(BaseModel):
    """Full episode replay payload returned by `GET /api/v1/replays/{run_id}`."""

    summary: EpisodeSummarySchema
    telemetry: list[dict[str, object]]
    events: list[AuditEventSchema]
