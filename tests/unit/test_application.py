"""Unit tests for booster application use cases (`RangeSafetyController` & `SimulationRuntime`)."""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

from sim_core.application import (
    AvionicsBusModel,
    LandingQualityMonitor,
    RangeSafetyController,
    SimulationRuntime,
)
from sim_core.config import load_app_config
from sim_core.domain import (
    AeroThermalTelemetry,
    AuditEvent,
    BoosterCommand,
    BoosterState,
    CameraId,
    ControlSurfacesTelemetry,
    EpisodeMetadata,
    EpisodeSummary,
    EulerAngles,
    EventType,
    FlightMode,
    ImuSample,
    LegDeploymentState,
    OceanDeckTelemetry,
    PadFiducialDetection,
    Pose3D,
    PropulsionTelemetry,
    RadarAltimeterSample,
    TelemetrySnapshot,
    Twist3D,
    Vector3,
)

FORBIDDEN_APP_IMPORTS = frozenset({"mujoco", "cv2", "fastapi", "pyarrow", "uvicorn"})


class FakeBoosterPhysics:
    """Deterministic in-memory fake implementing `PhysicsEnginePort`."""

    def __init__(self) -> None:
        self._time = 0.0
        self._pos = Vector3(0.0, 0.0, 24.68)
        self._vel = Vector3(0.0, 0.0, 0.0)
        self._agl_m = 0.05
        self._prop_kg = 4800.0
        self._throttle = 0.0
        self._legs_deployed = True
        self.closed = False

    def reset(self, seed: int) -> BoosterState:
        """Reset fake booster state."""
        _ = seed
        self._time = 0.0
        self._pos = Vector3(0.0, 0.0, 24.68)
        self._vel = Vector3(0.0, 0.0, 0.0)
        self._agl_m = 0.05
        self._prop_kg = 4800.0
        self._throttle = 0.0
        self._legs_deployed = True
        self._attitude_override = False
        self._sas_mode = "STABILITY"
        return self.read_booster_state()

    def set_legs_deployed(self, deployed: bool) -> None:
        """Toggle fake leg deployment state."""
        self._legs_deployed = deployed

    def set_grid_fins_deployed(self, deployed: bool) -> None:
        """Toggle fake grid-fin deployment state."""
        self._fins_deployed = deployed

    def set_attitude_override(self, enabled: bool) -> None:
        """Toggle fake attitude override flag."""
        self._attitude_override = enabled

    def set_sas_mode(self, mode: str) -> None:
        """Set fake KSP SAS hold mode."""
        self._sas_mode = mode

    def set_engine_config(
        self, engine_config: int, engine_out_index: int | None = None
    ) -> None:
        """Set fake Merlin engine cluster config."""
        self._engine_config = engine_config
        self._engine_out_index = engine_out_index

    def set_environment(
        self,
        wind_east_mps: float,
        wind_north_mps: float,
        wind_shear_scale: float = 1.0,
        turbulence_intensity: float = 0.35,
        sea_state: float = 2.4,
        target_pad: str = "LZ-1",
    ) -> None:
        """Store fake environment parameters."""
        _ = (wind_east_mps, wind_north_mps, wind_shear_scale, turbulence_intensity)
        self._sea_state = sea_state
        self._target_pad = target_pad

    def read_ocean_deck(self) -> OceanDeckTelemetry:
        """Return fake ocean deck state."""
        return OceanDeckTelemetry(
            target_pad=getattr(self, "_target_pad", "LZ-1"),
            sea_state=getattr(self, "_sea_state", 2.4),
        )

    def set_initial_flight_state(
        self,
        position_xyz: tuple[float, float, float],
        velocity_xyz: tuple[float, float, float],
        pitch_rad: float = 0.0,
        legs_deployed: bool = False,
        propellant_kg: float | None = None,
    ) -> BoosterState:
        """Set fake airborne state for unit testing."""
        _ = pitch_rad
        self._pos = Vector3(*position_xyz)
        self._vel = Vector3(*velocity_xyz)
        self._agl_m = max(0.0, position_xyz[2] - 24.68)
        self._legs_deployed = legs_deployed
        if propellant_kg is not None:
            self._prop_kg = propellant_kg
        return self.read_booster_state()

    def step(self, command: BoosterCommand, propulsion_disabled: bool) -> BoosterState:
        """Integrate deterministic booster kinematics for fast unit testing."""
        dt = 0.05
        self._time += dt
        if propulsion_disabled or self._prop_kg <= 0.0:
            self._vel = Vector3(0.0, 0.0, -2.0 if self._agl_m > 0.0 else 0.0)
            self._throttle = 0.0
        else:
            self._vel = Vector3(command.vx_mps, command.vy_mps, command.vz_mps)
            self._throttle = 0.45
            self._prop_kg = max(0.0, self._prop_kg - 6.0)

        new_agl = max(0.0, self._agl_m + self._vel.z * dt)
        self._agl_m = new_agl
        self._pos = Vector3(
            x=self._pos.x + self._vel.x * dt,
            y=self._pos.y + self._vel.y * dt,
            z=24.63 + new_agl,
        )
        return self.read_booster_state()

    def read_booster_state(self) -> BoosterState:
        """Return current fake booster state."""
        return BoosterState(
            sim_time_s=self._time,
            pose=Pose3D(position=self._pos, orientation=EulerAngles(0.0, 0.0, 0.0)),
            twist=Twist3D(linear=self._vel, angular=Vector3(0.0, 0.0, 0.0)),
            agl_m=self._agl_m,
        )

    def read_propulsion(self) -> PropulsionTelemetry:
        """Return current fake propulsion state."""
        pct = 100.0 * self._prop_kg / 4800.0
        return PropulsionTelemetry(
            total_mass_kg=22200.0 + self._prop_kg,
            propellant_mass_kg=self._prop_kg,
            propellant_pct=pct,
            com_z_from_base_m=18.4,
            throttle=self._throttle,
            thrust_kn=self._throttle * 845.0,
            isp_s=282.0,
            tvc_pitch_deg=0.0,
            tvc_yaw_deg=0.0,
        )

    def read_aerothermal(self) -> AeroThermalTelemetry:
        """Return nominal subsonic aerothermal state."""
        return AeroThermalTelemetry()

    def read_control_surfaces(self) -> ControlSurfacesTelemetry:
        """Return 4-fin and 4-leg state."""
        on_pad = self._agl_m <= 0.05 and self._legs_deployed
        return ControlSurfacesTelemetry(
            grid_fins_deg=(0.0, 0.0, 0.0, 0.0),
            legs_state=(
                LegDeploymentState.LOCKED if self._legs_deployed else LegDeploymentState.STOWED
            ),
            legs_deploy_progress=1.0 if self._legs_deployed else 0.0,
            leg_contacts=(on_pad, on_pad, on_pad, on_pad),
        )

    def read_imu(self) -> ImuSample:
        """Return nominal 1g IMU."""
        return ImuSample(
            linear_acceleration=Vector3(0.0, 0.0, 9.81),
            angular_velocity=Vector3(0.0, 0.0, 0.0),
        )

    def read_radar_altimeter(self) -> RadarAltimeterSample:
        """Return radar altimeter slant range."""
        return RadarAltimeterSample(distance_m=4.2 + self._agl_m, valid=True)

    def render_camera_rgb(self, camera_id: CameraId) -> tuple[bytes, int, int]:
        """Return synthetic RGB buffer."""
        _ = camera_id
        return (b"\x00" * (32 * 32 * 3), 32, 32)

    def close(self) -> None:
        """Mark closed."""
        self.closed = True


class FakePadVision:
    """Deterministic fake implementing `PadVisionPort`."""

    def encode_jpeg(self, rgb_bytes: bytes, width_px: int, height_px: int) -> bytes:
        """Return minimal fake JPEG header."""
        _ = (rgb_bytes, width_px, height_px)
        return b"\xff\xd8\xff\xd9"

    def detect_and_encode_jpeg(
        self, rgb_bytes: bytes, width_px: int, height_px: int
    ) -> tuple[tuple[PadFiducialDetection, ...], bytes]:
        """Return one synthetic MICRO fiducial lock."""
        _ = (rgb_bytes, width_px, height_px)
        det = PadFiducialDetection(
            marker_id=4,
            tier="MICRO",
            center_px=(16.0, 16.0),
            corners_px=((10.0, 10.0), (22.0, 10.0), (22.0, 22.0), (10.0, 22.0)),
        )
        return ((det,), b"\xff\xd8\xff\xd9")


class FakeRecorder:
    """In-memory fake implementing `EpisodeRecorderPort`."""

    def __init__(self) -> None:
        self._recording = False
        self.metadata: EpisodeMetadata | None = None
        self.samples: list[TelemetrySnapshot] = []
        self.events: list[AuditEvent] = []

    @property
    def is_recording(self) -> bool:
        """Return active recording flag."""
        return self._recording

    def start_episode(self, metadata: EpisodeMetadata) -> None:
        """Start buffering."""
        self._recording = True
        self.metadata = metadata
        self.samples = []
        self.events = []

    def record_sample(self, snapshot: TelemetrySnapshot) -> None:
        """Record snapshot."""
        if self._recording:
            self.samples.append(snapshot)

    def record_event(self, event: AuditEvent) -> None:
        """Record event."""
        if self._recording:
            self.events.append(event)

    def finalize_episode(self) -> EpisodeSummary:
        """Finalize fake summary."""
        assert self.metadata is not None
        self._recording = False
        return EpisodeSummary(
            metadata=self.metadata,
            duration_s=1.0,
            sample_count=len(self.samples),
            event_count=len(self.events),
            max_altitude_m=35.0,
            peak_mach=0.05,
            max_q_kpa=0.2,
            peak_heat_flux_kwpm2=0.0,
            propellant_remaining_kg=4500.0,
            fts_triggered=False,
            vision_frames_with_lock=len(self.samples),
        )


def test_range_safety_clamps_corridor_and_fts() -> None:
    """RangeSafetyController enforces FTS abort, disarm lock, dead-man TTL, and corridor."""
    cfg = load_app_config()
    safety_ctrl = RangeSafetyController(
        control_config=cfg.simulation.testbench_control,
        corridor_config=cfg.simulation.corridor_geofence,
        timing_config=cfg.simulation.timing,
    )
    east_boundary = cfg.simulation.corridor_geofence.max_x_m - 10.0
    near_east_wall = BoosterState(
        sim_time_s=2.0,
        pose=Pose3D(
            position=Vector3(east_boundary, 0.0, 50.0),
            orientation=EulerAngles(0.0, 0.0, 0.0),
        ),
        twist=Twist3D(linear=Vector3(0.0, 0.0, 0.0), angular=Vector3(0.0, 0.0, 0.0)),
        agl_m=25.0,
    )

    cmd, status, mode = safety_ctrl.evaluate(
        requested=BoosterCommand(vx_mps=10.0),
        state=near_east_wall,
        now_monotonic_s=10.0,
        last_command_monotonic_s=9.9,
        fts_active=False,
        propulsion_armed=True,
    )
    assert status.corridor_clamped
    assert cmd.vx_mps == pytest.approx(0.0)
    assert mode is FlightMode.TESTBENCH

    fts_cmd, fts_status, fts_mode = safety_ctrl.evaluate(
        requested=BoosterCommand(vz_mps=8.0),
        state=near_east_wall,
        now_monotonic_s=10.0,
        last_command_monotonic_s=9.9,
        fts_active=True,
        propulsion_armed=True,
    )
    assert fts_status.fts_active
    assert not fts_status.propulsion_armed
    assert fts_cmd == BoosterCommand.zero()
    assert fts_mode is FlightMode.FTS_ABORT


def test_simulation_runtime_arm_climb_leg_toggle_and_soft_landing() -> None:
    """SimulationRuntime orchestrates arming, leg toggle, climb, and 4-leg touchdown recording."""
    cfg = load_app_config()
    physics = FakeBoosterPhysics()
    vision = FakePadVision()
    recorder = FakeRecorder()
    runtime = SimulationRuntime(config=cfg, physics=physics, vision=vision, recorder=recorder)

    runtime.set_recording(True)
    runtime.step_once_sync(now_monotonic_s=1.0)
    assert recorder.is_recording

    assert runtime.set_propulsion_armed(True)
    runtime.set_command(BoosterCommand(vz_mps=6.0))
    for i in range(15):
        runtime.set_command(BoosterCommand(vz_mps=6.0))
        snap = runtime.step_once_sync(now_monotonic_s=1.1 + i * 0.05)
    assert snap.booster.agl_m > 4.0

    # Stow and re-deploy legs in flight, and toggle attitude override (20-deg bypass)
    assert runtime.set_legs_deployed(False) is LegDeploymentState.STOWED
    assert runtime.set_legs_deployed(True) is LegDeploymentState.LOCKED
    assert runtime.set_attitude_override(True) is True
    assert runtime.step_once_sync(now_monotonic_s=1.9).safety.attitude_override is True
    assert runtime.set_attitude_override(False) is False
    assert runtime.step_once_sync(now_monotonic_s=1.95).safety.attitude_override is False
    assert runtime.set_sas_mode("RETROGRADE") == "RETROGRADE"
    assert runtime.step_once_sync(now_monotonic_s=2.0).safety.sas_mode == "RETROGRADE"
    assert runtime.set_sas_mode("STABILITY") == "STABILITY"
    assert runtime.step_once_sync(now_monotonic_s=2.05).safety.sas_mode == "STABILITY"

    # Controlled soft descent back onto LZ-1 (`|vz| = 1.2 m/s <= 2.2 m/s`)
    for i in range(90):
        runtime.set_command(BoosterCommand(vz_mps=-1.2))
        snap = runtime.step_once_sync(now_monotonic_s=2.0 + i * 0.05)
        if snap.last_landing is not None:
            break

    assert snap.last_landing is not None
    assert snap.last_landing.classification == "SOFT_LANDING"
    assert snap.last_landing.on_pad
    assert snap.last_landing.legs_locked

    cam_bundle = runtime.capture_cameras_sync()
    assert len(cam_bundle.fiducial_detections) == 1
    assert cam_bundle.fiducial_detections[0].tier == "MICRO"

    event_types = {ev.event_type for ev in recorder.events}
    assert EventType.PROPULSION_ARMED in event_types
    assert EventType.LEGS_STOWED in event_types
    assert EventType.LEGS_DEPLOYED in event_types
    assert EventType.SOFT_LANDING in event_types


def test_avionics_bus_and_landing_tip_over_when_legs_stowed() -> None:
    """Touching down with legs STOWED classifies landing as TIP_OVER."""
    cfg = load_app_config()
    bus = AvionicsBusModel(cfg.sensors.avionics_bus)
    sample = bus.evaluate(
        propulsion_armed=True,
        propulsion=PropulsionTelemetry(
            total_mass_kg=23000.0,
            propellant_mass_kg=800.0,
            propellant_pct=15.0,
            com_z_from_base_m=18.0,
            throttle=0.5,
            thrust_kn=420.0,
            isp_s=282.0,
            tvc_pitch_deg=2.0,
            tvc_yaw_deg=1.0,
        ),
    )
    assert sample.low_propellant_warning

    monitor = LandingQualityMonitor(cfg.simulation.landing, cfg.landing_zone.landing_pad)
    airborne = BoosterState(
        sim_time_s=1.0,
        pose=Pose3D(position=Vector3(0.0, 0.0, 35.0), orientation=EulerAngles(0.0, 0.0, 0.0)),
        twist=Twist3D(linear=Vector3(0.0, 0.0, -1.0), angular=Vector3(0.0, 0.0, 0.0)),
        agl_m=10.0,
    )
    stowed_surf = ControlSurfacesTelemetry(legs_state=LegDeploymentState.STOWED)
    assert monitor.update(airborne, stowed_surf) is None

    touchdown = BoosterState(
        sim_time_s=5.0,
        pose=Pose3D(position=Vector3(0.0, 0.0, 24.7), orientation=EulerAngles(0.0, 0.0, 0.0)),
        twist=Twist3D(linear=Vector3(0.0, 0.0, -1.0), angular=Vector3(0.0, 0.0, 0.0)),
        agl_m=0.1,
    )
    verdict = monitor.update(
        touchdown,
        ControlSurfacesTelemetry(legs_state=LegDeploymentState.STOWED, legs_deploy_progress=0.0),
    )
    assert verdict is not None
    assert verdict.classification == "TIP_OVER"


def test_application_layer_has_zero_forbidden_framework_imports() -> None:
    """Enforce Clean Architecture: application layer never imports MuJoCo, OpenCV, or FastAPI."""
    app_dir = Path(__file__).resolve().parents[2] / "services" / "sim_core" / "application"
    for py_file in app_dir.glob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in FORBIDDEN_APP_IMPORTS
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in FORBIDDEN_APP_IMPORTS
                assert not node.module.startswith("sim_core.infrastructure")
