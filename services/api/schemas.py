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


class PropulsionConfigRequest(BaseModel):
    """Configure live Merlin engine count (1/3/9) and optional Engine-Out fault injection."""

    engine_config: int = Field(default=1, description="Active Merlin cluster: 1, 3, or 9.")
    engine_out_index: int | None = Field(
        default=None,
        ge=0,
        le=8,
        description="Optional failed Merlin index (0=center, 1..8=outer ring) or null for nominal.",
    )


class EnvironmentConfigRequest(BaseModel):
    """Configure 3D wind shear, Dryden turbulence, Atlantic sea state, and target pad."""

    wind_east_mps: float = Field(default=4.5, ge=-45.0, le=45.0)
    wind_north_mps: float = Field(default=-2.0, ge=-45.0, le=45.0)
    wind_shear_scale: float = Field(default=1.0, ge=0.0, le=2.5)
    turbulence_intensity: float = Field(default=0.35, ge=0.0, le=1.0)
    sea_state: float = Field(default=2.4, ge=0.0, le=5.0)
    target_pad: str = Field(default="LZ-1", description="Target pad: LZ-1 or ASDS-01.")


class MissionScenarioRequest(BaseModel):
    """Custom Mission Builder scenario payload for live launch or headless replay simulation."""

    name: str = Field(default="custom_mission", min_length=2, max_length=48)
    target_pad: str = Field(default="LZ-1", description="LZ-1 or ASDS-01.")
    altitude_m: float = Field(default=1500.0, ge=0.0, le=85000.0)
    offset_east_m: float = Field(default=450.0, ge=-140000.0, le=140000.0)
    offset_north_m: float = Field(default=0.0, ge=-50000.0, le=50000.0)
    vx_mps: float = Field(default=-35.0, ge=-2500.0, le=2500.0)
    vy_mps: float = Field(default=0.0, ge=-1000.0, le=1000.0)
    vz_mps: float = Field(default=-55.0, ge=-1500.0, le=1500.0)
    pitch_deg: float = Field(default=10.0, ge=-90.0, le=90.0)
    propellant_pct: float = Field(default=75.0, ge=5.0, le=100.0)
    engine_config: int = Field(default=1, description="1, 3, or 9 Merlin engines.")
    engine_out_index: int | None = Field(default=None, ge=0, le=8)
    wind_east_mps: float = Field(default=6.0, ge=-45.0, le=45.0)
    wind_north_mps: float = Field(default=-2.5, ge=-45.0, le=45.0)
    wind_shear_scale: float = Field(default=1.0, ge=0.0, le=2.5)
    turbulence_intensity: float = Field(default=0.35, ge=0.0, le=1.0)
    sea_state: float = Field(default=2.4, ge=0.0, le=5.0)
    legs_deployed: bool = Field(default=False)
    grid_fins_deployed: bool = Field(default=True)
    seed: int = Field(default=42, ge=0)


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
    """Instantaneous variable-mass propulsion, Merlin cluster, slosh, and 2-axis TVC gimbal."""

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
    slosh_offset_m: list[float] = Field(default_factory=lambda: [0.0, 0.0])


class AeroThermalSchema(BaseModel):
    """Instantaneous Mach, wind, dynamic pressure `q`, heating, soot, and plasma sheath."""

    mach: float
    dynamic_pressure_kpa: float
    air_density_kgpm3: float
    aoa_retro_deg: float
    aero_drag_kn: float
    heat_flux_kwpm2: float
    tps_temp_k: float
    plasma_index: float
    plasma_frequency_ghz: float = 0.0
    plasma_blackout: bool
    g_load_axial: float
    wind_enu_mps: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0])
    wind_gust_mps: float = 0.0
    soot_index: float = 0.0
    prandtl_glauert_index: float = 0.0


class ControlSurfacesSchema(BaseModel):
    """Instantaneous 4 Grid Fins, 6 cold-gas N2 RCS channels, and 4 Crush-Core Legs."""

    grid_fins_deg: list[float]
    grid_fins_state: str = "DEPLOYED"
    grid_fins_deploy_progress: float = 1.0
    legs_state: str
    legs_deploy_progress: float
    leg_contacts: list[bool]
    rcs_thrusters: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0, 0.0, 0.0, 0.0])
    leg_crush_pct: list[float] = Field(default_factory=lambda: [0.0, 0.0, 0.0, 0.0])
    crush_core_tripped: bool = False


class OceanDeckSchema(BaseModel):
    """Synchronized 6-DoF Atlantic Ocean ASDS-01 barge pose & target pad state."""

    target_pad: str = "LZ-1"
    sea_state: float = 2.4
    heave_m: float = 0.0
    roll_rad: float = 0.0
    pitch_rad: float = 0.0
    deck_z_m: float = 0.36


class UpperStageSchema(BaseModel):
    """Full-stack Stage 2, Merlin Vacuum engine, split fairing, and satellite payload state."""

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
    """Simulator real-time health diagnostics (RTF, physics Hz, camera FPS, streaming)."""

    sim_rtf: float = 0.0
    physics_hz: float = 0.0
    camera_fps: float = 0.0
    jpeg_quality: int = 80
    telemetry_encoding: str = "json"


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
    ocean_deck: OceanDeckSchema = Field(default_factory=OceanDeckSchema)
    upper_stage: UpperStageSchema | None = None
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
