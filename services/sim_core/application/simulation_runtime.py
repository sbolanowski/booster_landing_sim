"""Decoupled 200 Hz booster simulation runtime with latest-snapshot camera/telemetry mailboxes."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import threading
import time
from datetime import UTC, datetime

from sim_core.application.avionics_bus import AvionicsBusModel
from sim_core.application.landing_monitor import LandingQualityMonitor
from sim_core.application.perf_monitor import RuntimePerformanceMonitor
from sim_core.application.range_safety import RangeSafetyController
from sim_core.config.constants import MILLISECONDS_PER_SECOND
from sim_core.config.models import AppConfig
from sim_core.domain.entities import (
    AuditEvent,
    CameraBundle,
    CameraFrame,
    EpisodeMetadata,
    EpisodeSummary,
    LandingQuality,
    TelemetrySnapshot,
)
from sim_core.domain.enums import (
    CameraId,
    EventType,
    FlightMode,
    GridFinsDeploymentState,
    LegDeploymentState,
    ReentryPhase,
)
from sim_core.domain.ports import (
    EpisodeRecorderPort,
    PadVisionPort,
    PhysicsEnginePort,
)
from sim_core.domain.value_objects import BoosterCommand, PadFiducialDetection


def _utc_now_iso() -> str:
    """Return current UTC time formatted as compact ISO-8601 string."""
    return datetime.now(tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _generate_run_id(mission_name: str, seed: int) -> str:
    """Create a sortable, URL-safe unique episode run identifier."""
    stamp = datetime.now(tz=UTC).strftime("%Y%m%d_%H%M%S_%f")
    return f"{mission_name}_s{seed}_{stamp}"


def _wall_time_ms() -> int:
    """Return current wall-clock Unix timestamp in milliseconds."""
    return int(time.time() * MILLISECONDS_PER_SECOND)


class SimulationRuntime:
    """Orchestrates the decoupled 200 Hz booster physics loop, dual cameras, FTS, and recorder."""

    def __init__(
        self,
        config: AppConfig,
        physics: PhysicsEnginePort,
        vision: PadVisionPort,
        recorder: EpisodeRecorderPort,
        lazy_cameras: bool = False,
        idle_sleep: bool = False,
        idle_grace_s: float = 3.0,
        batch_substeps: int = 4,
    ) -> None:
        """Initialize the booster simulation runtime with injected Clean Architecture ports."""
        self._config = config
        self._physics = physics
        self._vision = vision
        self._recorder = recorder
        self._lazy_cameras = lazy_cameras
        self._idle_sleep = idle_sleep
        self._idle_grace_s = max(0.25, float(idle_grace_s))
        self._batch_substeps = max(1, int(batch_substeps))
        self._safety = RangeSafetyController(
            control_config=config.simulation.testbench_control,
            corridor_config=config.simulation.corridor_geofence,
            timing_config=config.simulation.timing,
        )
        self._avionics_bus = AvionicsBusModel(bus_config=config.sensors.avionics_bus)
        self._landing_monitor = LandingQualityMonitor(
            landing_config=config.simulation.landing,
            pad_config=config.landing_zone.landing_pad,
        )
        self._perf_monitor = RuntimePerformanceMonitor()

        self._control_lock = threading.Lock()
        self._mailbox_lock = threading.Lock()
        self._telemetry_cond = threading.Condition(self._mailbox_lock)
        self._camera_cond = threading.Condition(self._mailbox_lock)
        self._camera_demand_count: int = 0
        self._telemetry_demand_count: int = 0
        self._camera_active_event = threading.Event()
        self._physics_active_event = threading.Event()
        self._last_activity_mono: float = time.monotonic()
        self._physics_is_idle: bool = False
        if not lazy_cameras:
            self._camera_active_event.set()
        if not idle_sleep:
            self._physics_active_event.set()
        self._stop_event = threading.Event()
        self._physics_thread: threading.Thread | None = None
        self._camera_thread: threading.Thread | None = None
        self._vision_pool = ThreadPoolExecutor(
            max_workers=2, thread_name_prefix="booster-vision"
        )

        self._seed: int = config.mission.default_seed
        self._run_id: str = _generate_run_id(config.mission.name, self._seed)
        self._requested_cmd: BoosterCommand = BoosterCommand.zero()
        self._last_cmd_monotonic: float = 0.0
        self._fts_active: bool = False
        self._propulsion_armed: bool = False
        self._attitude_override: bool = False
        self._sas_mode: str = "STABILITY"
        self._pending_reset: tuple[int, bool] | None = None
        self._pending_spawn: (
            tuple[
                tuple[float, float, float],
                tuple[float, float, float],
                float,
                bool,
                bool,
                float | None,
            ]
            | None
        ) = None
        self._pending_recording_toggle: bool | None = None

        self._telemetry_seq: int = 0
        self._camera_seq: int = 0
        self._latest_fiducials: tuple[PadFiducialDetection, ...] = ()
        self._prev_corridor_clamped: bool = False
        self._prev_vision_locked: bool = False
        self._prev_propellant_low: bool = False
        self._prev_propellant_depleted: bool = False
        self._prev_plasma_blackout: bool = False
        self._prev_tps_overheat: bool = False
        self._running_max_q_kpa: float = 0.0
        self._max_q_reported: bool = False

        self._latest_telemetry: TelemetrySnapshot | None = None
        self._latest_cameras: CameraBundle | None = None
        self._cached_belly_frame: CameraFrame | None = None
        self._last_saved_summary: EpisodeSummary | None = None

        if config.mission.auto_record:
            self._start_recording_internal(sim_time_s=0.0)

        self._publish_initial_state(include_cameras=False)

    def _derive_reentry_phase(
        self,
        mode: FlightMode,
        agl_m: float,
        vz_mps: float,
        throttle: float,
        legs_state: LegDeploymentState,
    ) -> ReentryPhase:
        """Derive active reentry/testbench flight phase label for HUD & FDR telemetry."""
        if mode is FlightMode.FTS_ABORT:
            return ReentryPhase.FTS_ABORT
        if agl_m <= 0.6 and abs(vz_mps) < 0.4 and throttle < 0.02:
            return ReentryPhase.TOUCHDOWN_LANDED
        if vz_mps < -1.0 and throttle > 0.15:
            if legs_state is LegDeploymentState.LOCKED and agl_m < 60.0:
                return ReentryPhase.LEG_DEPLOY_TERMINAL
            return ReentryPhase.LANDING_BURN_HOVERSLAM
        return ReentryPhase.TESTBENCH

    def _publish_initial_state(self, include_cameras: bool = True) -> None:
        """Populate initial telemetry (and optionally camera) mailboxes before threads start."""
        state = self._physics.read_booster_state()
        propulsion = self._physics.read_propulsion()
        aerothermal = self._physics.read_aerothermal()
        surfaces = self._physics.read_control_surfaces()
        imu = self._physics.read_imu()
        radar = self._physics.read_radar_altimeter()
        if include_cameras:
            self._capture_cameras_internal(state.sim_time_s)

        safe_cmd, safety, mode = self._safety.evaluate(
            requested=BoosterCommand.zero(),
            state=state,
            now_monotonic_s=time.monotonic(),
            last_command_monotonic_s=0.0,
            fts_active=self._fts_active,
            propulsion_armed=self._propulsion_armed,
            propellant_depleted=propulsion.propellant_mass_kg <= 0.0,
            attitude_override=self._attitude_override,
            sas_mode=self._sas_mode,
        )
        bus_sample = self._avionics_bus.evaluate(
            propulsion_armed=safety.propulsion_armed,
            propulsion=propulsion,
        )
        phase = self._derive_reentry_phase(
            mode=mode,
            agl_m=state.agl_m,
            vz_mps=state.twist.linear.z,
            throttle=propulsion.throttle,
            legs_state=surfaces.legs_state,
        )
        snapshot = TelemetrySnapshot(
            run_id=self._run_id,
            seq=self._telemetry_seq,
            sim_time_s=state.sim_time_s,
            wall_time_ms=_wall_time_ms(),
            mode=mode,
            reentry_phase=phase,
            recording=self._recorder.is_recording,
            booster=state,
            propulsion=propulsion,
            aerothermal=aerothermal,
            surfaces=surfaces,
            imu=imu,
            radar_altimeter=radar,
            avionics_bus=bus_sample,
            command_applied=safe_cmd,
            safety=safety,
            fiducial_detections=self._latest_fiducials,
            last_landing=self._landing_monitor.last_landing,
            performance=self._perf_monitor.snapshot(time.monotonic()),
            ocean_deck=self._physics.read_ocean_deck(),
        )
        with self._mailbox_lock:
            self._latest_telemetry = snapshot
            self._telemetry_cond.notify_all()

    def start(self) -> None:
        """Start decoupled 200 Hz booster physics and 12 Hz dual-camera threads."""
        if self._physics_thread is not None and self._physics_thread.is_alive():
            return
        self._stop_event.clear()
        self._physics_thread = threading.Thread(
            target=self._run_physics_loop,
            name="booster-physics-loop",
            daemon=True,
        )
        self._camera_thread = threading.Thread(
            target=self._run_camera_loop,
            name="booster-camera-loop",
            daemon=True,
        )
        self._physics_thread.start()
        self._camera_thread.start()

    def stop(self) -> None:
        """Gracefully stop background loops, finalize active recording, and release GL."""
        self._stop_event.set()
        self._camera_active_event.set()
        self._physics_active_event.set()
        with self._mailbox_lock:
            self._telemetry_cond.notify_all()
            self._camera_cond.notify_all()
        if self._physics_thread is not None:
            self._physics_thread.join(timeout=3.0)
            self._physics_thread = None
        if self._camera_thread is not None:
            self._camera_thread.join(timeout=3.0)
            self._camera_thread = None
        self._vision_pool.shutdown(wait=False, cancel_futures=True)
        if self._recorder.is_recording:
            self._last_saved_summary = self._recorder.finalize_episode()
        self._physics.close()

    def set_command(self, command: BoosterCommand) -> None:
        """Update the latest operator or guidance velocity/yaw-rate setpoint."""
        cancel_sas = False
        with self._control_lock:
            self._requested_cmd = command
            self._last_cmd_monotonic = time.monotonic()
            if self._sas_mode != "STABILITY" and (
                abs(command.vx_mps) > 0.25 or abs(command.vy_mps) > 0.25
            ):
                self._sas_mode = "STABILITY"
                cancel_sas = True
        if cancel_sas:
            self._physics.set_sas_mode("STABILITY")
        self._mark_activity()

    def trigger_fts(self) -> None:
        """Engage Flight Termination System (FTS / E-Stop), cutting propulsion immediately."""
        with self._control_lock:
            was_active = self._fts_active
            self._fts_active = True
            self._propulsion_armed = False
            self._attitude_override = False
            self._sas_mode = "STABILITY"
            self._requested_cmd = BoosterCommand.zero()
        self._physics.set_attitude_override(False)
        self._physics.set_sas_mode("STABILITY")
        if not was_active:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=self._physics.read_booster_state().sim_time_s,
                    wall_time_ms=_wall_time_ms(),
                    event_type=EventType.FTS_TRIGGERED,
                    message="Flight Termination System (FTS) engaged; Merlin propulsion cut.",
                )
            )

    def set_propulsion_armed(self, armed: bool) -> bool:
        """Arm or disarm Merlin engine propulsion and TVC hydraulics."""
        prop = self._physics.read_propulsion()
        with self._control_lock:
            if armed:
                if self._fts_active or prop.propellant_mass_kg <= 0.0:
                    self._propulsion_armed = False
                    return False
                if not self._propulsion_armed:
                    self._propulsion_armed = True
                    self._recorder.record_event(
                        AuditEvent(
                            sim_time_s=self._physics.read_booster_state().sim_time_s,
                            wall_time_ms=_wall_time_ms(),
                            event_type=EventType.PROPULSION_ARMED,
                            message="Merlin propulsion & TVC hydraulics armed.",
                            payload={"propellant_kg": prop.propellant_mass_kg},
                        )
                    )
                return True

            if self._propulsion_armed:
                self._propulsion_armed = False
                self._requested_cmd = BoosterCommand.zero()
                self._recorder.record_event(
                    AuditEvent(
                        sim_time_s=self._physics.read_booster_state().sim_time_s,
                        wall_time_ms=_wall_time_ms(),
                        event_type=EventType.PROPULSION_DISARMED,
                        message="Merlin propulsion disarmed.",
                        payload={"propellant_kg": prop.propellant_mass_kg},
                    )
                )
            return False

    def set_legs_deployed(self, deployed: bool) -> LegDeploymentState:
        """Command the 4 shock-absorbing landing legs to deploy (True) or stow (False)."""
        self._physics.set_legs_deployed(deployed)
        sim_t = self._physics.read_booster_state().sim_time_s
        self._recorder.record_event(
            AuditEvent(
                sim_time_s=sim_t,
                wall_time_ms=_wall_time_ms(),
                event_type=EventType.LEGS_DEPLOYED if deployed else EventType.LEGS_STOWED,
                message=(
                    "4 landing legs commanded to DEPLOY."
                    if deployed
                    else "4 landing legs commanded to STOW upward."
                ),
                payload={"deployed": deployed},
            )
        )
        return self._physics.read_control_surfaces().legs_state

    def set_grid_fins_deployed(self, deployed: bool) -> GridFinsDeploymentState:
        """Command the 4 cast-titanium grid fins to unfold (True) or stow flat (False)."""
        self._physics.set_grid_fins_deployed(deployed)
        sim_t = self._physics.read_booster_state().sim_time_s
        self._recorder.record_event(
            AuditEvent(
                sim_time_s=sim_t,
                wall_time_ms=_wall_time_ms(),
                event_type=(
                    EventType.GRID_FINS_DEPLOYED if deployed else EventType.GRID_FINS_STOWED
                ),
                message=(
                    "4 titanium grid fins commanded to DEPLOY (90 deg into airflow)."
                    if deployed
                    else "4 titanium grid fins commanded to STOW flat against fuselage."
                ),
                payload={"deployed": deployed},
            )
        )
        return self._physics.read_control_surfaces().grid_fins_state

    def set_attitude_override(self, enabled: bool) -> bool:
        """Enable (True) unlimited 360-deg attitude override or restore (False) 20-deg SAS limit."""
        with self._control_lock:
            if enabled and self._fts_active:
                self._attitude_override = False
                self._physics.set_attitude_override(False)
                return False
            changed = self._attitude_override != enabled
            self._attitude_override = enabled
        self._physics.set_attitude_override(enabled)
        if changed:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=self._physics.read_booster_state().sim_time_s,
                    wall_time_ms=_wall_time_ms(),
                    event_type=(
                        EventType.ATTITUDE_OVERRIDE_ENABLED
                        if enabled
                        else EventType.ATTITUDE_OVERRIDE_DISABLED
                    ),
                    message=(
                        "Flight control OVERRIDE engaged (20-deg tilt limit bypassed)."
                        if enabled
                        else "Flight control OVERRIDE disengaged (20-deg SAS tilt limit active)."
                    ),
                    payload={"attitude_override": enabled},
                )
            )
        return enabled

    def set_sas_mode(self, mode: str) -> str:
        """Set KSP-style SAS vector hold mode (STABILITY, PROGRADE, RETROGRADE, etc.)."""
        valid_modes = {
            "STABILITY",
            "PROGRADE",
            "RETROGRADE",
            "NORMAL",
            "ANTINORMAL",
            "RADIAL_OUT",
            "RADIAL_IN",
            "TARGET_PAD",
        }
        normalized = mode.upper().strip()
        if normalized not in valid_modes:
            normalized = "STABILITY"
        with self._control_lock:
            if self._fts_active:
                self._sas_mode = "STABILITY"
                self._physics.set_sas_mode("STABILITY")
                return "STABILITY"
            self._sas_mode = normalized
        self._physics.set_sas_mode(normalized)
        return normalized

    def set_engine_config(
        self, engine_config: int, engine_out_index: int | None = None
    ) -> dict[str, int | None]:
        """Configure live Merlin engine cluster (1 / 3 / 9) and optional Engine-Out fault."""
        cfg = engine_config if engine_config in (1, 3, 9) else 1
        out_idx = engine_out_index if (engine_out_index is not None and 0 <= engine_out_index <= 8) else None
        self._physics.set_engine_config(cfg, out_idx)
        if out_idx is not None:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=self._physics.read_booster_state().sim_time_s,
                    wall_time_ms=_wall_time_ms(),
                    event_type=EventType.ENGINE_OUT_FAULT,
                    message=f"Merlin engine-out fault injected on engine #{out_idx} ({cfg}-eng mode).",
                    payload={"engine_config": cfg, "engine_out_index": out_idx},
                )
            )
        prop = self._physics.read_propulsion()
        return {
            "engine_config": prop.engine_config,
            "active_engines": prop.active_engines,
            "engine_out_index": prop.engine_out_index,
        }

    def set_environment(
        self,
        wind_east_mps: float,
        wind_north_mps: float,
        wind_shear_scale: float = 1.0,
        turbulence_intensity: float = 0.35,
        sea_state: float = 2.4,
        target_pad: str = "LZ-1",
    ) -> dict[str, object]:
        """Configure 3D wind shear, Dryden turbulence, Atlantic sea state, and target pad."""
        self._physics.set_environment(
            wind_east_mps=wind_east_mps,
            wind_north_mps=wind_north_mps,
            wind_shear_scale=wind_shear_scale,
            turbulence_intensity=turbulence_intensity,
            sea_state=sea_state,
            target_pad=target_pad,
        )
        od = self._physics.read_ocean_deck()
        return {
            "wind_east_mps": wind_east_mps,
            "wind_north_mps": wind_north_mps,
            "wind_shear_scale": wind_shear_scale,
            "turbulence_intensity": turbulence_intensity,
            "sea_state": od.sea_state,
            "target_pad": od.target_pad,
        }

    def request_reset(self, seed: int | None = None, record_episode: bool = False) -> str:
        """Schedule a deterministic simulation reset on the physics thread."""
        with self._control_lock:
            next_seed = self._seed if seed is None else seed
            next_run_id = _generate_run_id(self._config.mission.name, next_seed)
            self._seed = next_seed
            self._run_id = next_run_id
            self._fts_active = False
            self._propulsion_armed = False
            self._attitude_override = False
            self._sas_mode = "STABILITY"
            self._requested_cmd = BoosterCommand.zero()
            self._last_cmd_monotonic = 0.0
            self._pending_reset = (next_seed, record_episode)
        self._mark_activity()
        return next_run_id

    def request_airborne_spawn(
        self,
        position_xyz: tuple[float, float, float],
        velocity_xyz: tuple[float, float, float],
        pitch_rad: float = 0.0,
        legs_deployed: bool = False,
        armed: bool = True,
        propellant_kg: float | None = None,
    ) -> str:
        """Schedule a clean airborne approach spawn safely on the physics thread."""
        with self._control_lock:
            next_run_id = _generate_run_id(self._config.mission.name, self._seed)
            self._run_id = next_run_id
            self._fts_active = False
            self._propulsion_armed = armed
            self._attitude_override = False
            self._sas_mode = "STABILITY"
            self._requested_cmd = BoosterCommand.zero()
            self._last_cmd_monotonic = time.monotonic()
            self._pending_spawn = (
                position_xyz,
                velocity_xyz,
                pitch_rad,
                legs_deployed,
                armed,
                propellant_kg,
            )
        self._mark_activity()
        return next_run_id

    def set_recording(self, enabled: bool) -> None:
        """Request starting or stopping Flight Data Recorder persistence."""
        with self._control_lock:
            self._pending_recording_toggle = enabled
        self._mark_activity()

    def step_once_sync(self, now_monotonic_s: float | None = None) -> TelemetrySnapshot:
        """Execute one deterministic 200 Hz booster tick synchronously (used in tests/CLI)."""
        now_mono = time.monotonic() if now_monotonic_s is None else now_monotonic_s
        self._process_pending_controls()

        with self._control_lock:
            requested = self._requested_cmd
            last_cmd_mono = self._last_cmd_monotonic
            fts = self._fts_active
            armed = self._propulsion_armed
            override = self._attitude_override
            sas_mode = self._sas_mode
            run_id = self._run_id

        prev_state = self._physics.read_booster_state()
        prev_prop = self._physics.read_propulsion()
        depleted = prev_prop.propellant_mass_kg <= 0.0

        safe_cmd, safety, mode = self._safety.evaluate(
            requested=requested,
            state=prev_state,
            now_monotonic_s=now_mono,
            last_command_monotonic_s=last_cmd_mono,
            fts_active=fts,
            propulsion_armed=armed,
            propellant_depleted=depleted,
            attitude_override=override,
            sas_mode=sas_mode,
        )

        propulsion_off = safety.fts_active or not safety.propulsion_armed or depleted
        next_state = self._physics.step(command=safe_cmd, propulsion_disabled=propulsion_off)
        step_dt = max(0.0, next_state.sim_time_s - prev_state.sim_time_s)
        self._perf_monitor.record_physics_batch(now_mono, step_dt, 1)

        propulsion = self._physics.read_propulsion()
        aerothermal = self._physics.read_aerothermal()
        surfaces = self._physics.read_control_surfaces()
        if propulsion.propellant_mass_kg <= 0.0 and armed:
            with self._control_lock:
                self._propulsion_armed = False

        landing_event = self._landing_monitor.update(next_state, surfaces)
        if landing_event is not None:
            self._record_landing_event(landing_event)

        imu = self._physics.read_imu()
        radar = self._physics.read_radar_altimeter()
        bus_sample = self._avionics_bus.evaluate(
            propulsion_armed=safety.propulsion_armed,
            propulsion=propulsion,
        )
        phase = self._derive_reentry_phase(
            mode=mode,
            agl_m=next_state.agl_m,
            vz_mps=next_state.twist.linear.z,
            throttle=propulsion.throttle,
            legs_state=surfaces.legs_state,
        )

        self._telemetry_seq += 1
        snapshot = TelemetrySnapshot(
            run_id=run_id,
            seq=self._telemetry_seq,
            sim_time_s=next_state.sim_time_s,
            wall_time_ms=_wall_time_ms(),
            mode=mode,
            reentry_phase=phase,
            recording=self._recorder.is_recording,
            booster=next_state,
            propulsion=propulsion,
            aerothermal=aerothermal,
            surfaces=surfaces,
            imu=imu,
            radar_altimeter=radar,
            avionics_bus=bus_sample,
            command_applied=safe_cmd,
            safety=safety,
            fiducial_detections=self._latest_fiducials,
            last_landing=self._landing_monitor.last_landing,
            performance=self._perf_monitor.snapshot(now_mono),
            ocean_deck=self._physics.read_ocean_deck(),
        )

        self._record_edge_events(snapshot)
        self._recorder.record_sample(snapshot)

        with self._mailbox_lock:
            self._latest_telemetry = snapshot
            self._telemetry_cond.notify_all()
        return snapshot

    def capture_cameras_sync(self) -> CameraBundle:
        """Render `interstage_cam` and `belly_cam` synchronously."""
        sim_time_s = self._physics.read_booster_state().sim_time_s
        return self._capture_cameras_internal(sim_time_s)

    def get_latest_telemetry(self) -> TelemetrySnapshot:
        """Return the most recent immutable `TelemetrySnapshot` from the mailbox."""
        with self._mailbox_lock:
            if self._latest_telemetry is None:
                raise RuntimeError("Telemetry mailbox is not initialized.")
            return self._latest_telemetry

    @property
    def is_physics_idle(self) -> bool:
        """Return True when the physics loop is currently parked in deep idle auto-pause."""
        return self._physics_is_idle

    def _mark_activity(self) -> None:
        """Record live operator/client activity and wake the physics loop immediately."""
        with self._mailbox_lock:
            self._last_activity_mono = time.monotonic()
            self._physics_active_event.set()

    def acquire_telemetry_consumer(self) -> None:
        """Register an active live telemetry/command client, waking the physics loop."""
        with self._mailbox_lock:
            self._telemetry_demand_count += 1
            self._last_activity_mono = time.monotonic()
            self._physics_active_event.set()

    def release_telemetry_consumer(self) -> None:
        """Unregister a telemetry/command client, enabling deep idle sleep when unused."""
        with self._mailbox_lock:
            self._telemetry_demand_count = max(0, self._telemetry_demand_count - 1)
            self._last_activity_mono = time.monotonic()
            if (
                self._idle_sleep
                and self._telemetry_demand_count == 0
                and self._camera_demand_count == 0
                and not self._recorder.is_recording
            ):
                self._physics_active_event.clear()

    def acquire_camera_consumer(self) -> None:
        """Register an active camera stream subscriber, waking lazy OSMesa rendering."""
        with self._mailbox_lock:
            self._camera_demand_count += 1
            self._last_activity_mono = time.monotonic()
            self._camera_active_event.set()
            self._physics_active_event.set()

    def release_camera_consumer(self) -> None:
        """Unregister a camera subscriber, allowing OSMesa to idle when count hits zero."""
        with self._mailbox_lock:
            self._camera_demand_count = max(0, self._camera_demand_count - 1)
            if (
                self._lazy_cameras
                and self._camera_demand_count == 0
                and not self._recorder.is_recording
            ):
                self._camera_active_event.clear()
            if (
                self._idle_sleep
                and self._telemetry_demand_count == 0
                and self._camera_demand_count == 0
                and not self._recorder.is_recording
            ):
                self._physics_active_event.clear()

    def wait_for_telemetry(self, last_seq: int, timeout_s: float = 0.25) -> TelemetrySnapshot:
        """Block until a newer telemetry snapshot (`seq != last_seq`) is published or timeout."""
        with self._telemetry_cond:
            if (
                self._latest_telemetry is not None
                and self._latest_telemetry.seq == last_seq
                and not self._stop_event.is_set()
            ):
                self._telemetry_cond.wait(timeout=timeout_s)
            if self._latest_telemetry is None:
                raise RuntimeError("Telemetry mailbox is not initialized.")
            return self._latest_telemetry

    def wait_for_cameras(self, last_seq: int, timeout_s: float = 0.5) -> CameraBundle:
        """Block until a newer camera bundle (`seq != last_seq`) is published or timeout."""
        with self._camera_cond:
            if (
                (self._latest_cameras is None or self._latest_cameras.seq == last_seq)
                and not self._stop_event.is_set()
            ):
                self._camera_cond.wait(timeout=timeout_s)
            if self._latest_cameras is not None:
                return self._latest_cameras
        return self.capture_cameras_sync()

    def get_latest_cameras(self) -> CameraBundle:
        """Return the most recent immutable `CameraBundle` from the mailbox."""
        with self._mailbox_lock:
            if self._latest_cameras is not None:
                return self._latest_cameras
        return self.capture_cameras_sync()

    def get_last_saved_summary(self) -> EpisodeSummary | None:
        """Return the summary of the most recently finalized recorded episode, if any."""
        with self._mailbox_lock:
            return self._last_saved_summary

    def _run_physics_loop(self) -> None:
        """200 Hz fixed-timestep booster physics loop using 50 Hz × 4 batched substepping
        and deep idle auto-pause when no live telemetry/camera clients are connected."""
        timing = self._config.simulation.timing
        dt = timing.physics_dt_s
        batch_substeps = self._batch_substeps
        max_substeps = max(batch_substeps, timing.max_catchup_substeps)
        telemetry_period = 1.0 / timing.telemetry_rate_hz

        next_step_wall = time.monotonic()
        last_telemetry_wall = 0.0

        while not self._stop_event.is_set():
            now_mono = time.monotonic()
            self._process_pending_controls()

            # Deep idle auto-pause: when 0 live clients are connected and not recording
            # (e.g. operator is in Replay & Audit), sleep cleanly to cut Docker VM CPU to ~0%.
            if (
                self._idle_sleep
                and self._telemetry_demand_count == 0
                and self._camera_demand_count == 0
                and not self._recorder.is_recording
                and (now_mono - self._last_activity_mono) >= self._idle_grace_s
            ):
                self._physics_is_idle = True
                self._physics_active_event.clear()
                self._physics_active_event.wait(timeout=0.5)
                next_step_wall = time.monotonic()
                continue
            self._physics_is_idle = False

            with self._control_lock:
                requested = self._requested_cmd
                last_cmd_mono = self._last_cmd_monotonic
                fts = self._fts_active
                armed = self._propulsion_armed
                override = self._attitude_override
                sas_mode = self._sas_mode
                run_id = self._run_id

            # Run 4 consecutive dt=0.005s substeps per 20ms wake (50 Hz wall wakeups -> exact 200 Hz physics)
            behind_s = now_mono - next_step_wall
            needed = max(batch_substeps, int(behind_s / dt) + batch_substeps)
            substeps = min(max_substeps, needed)

            next_state = self._physics.read_booster_state()
            prop_now = self._physics.read_propulsion()
            surfaces_now = None
            step_with_surfaces = getattr(self._physics, "step_with_surfaces", None)
            safe_cmd = BoosterCommand.zero()
            safety_out = None
            mode_out = None
            batch_sim_dt = 0.0

            for _ in range(substeps):
                prev_state = next_state
                depleted = prop_now.propellant_mass_kg <= 0.0
                safe_cmd, safety_out, mode_out = self._safety.evaluate(
                    requested=requested,
                    state=prev_state,
                    now_monotonic_s=now_mono,
                    last_command_monotonic_s=last_cmd_mono,
                    fts_active=fts,
                    propulsion_armed=armed,
                    propellant_depleted=depleted,
                    attitude_override=override,
                    sas_mode=sas_mode,
                )
                propulsion_off = (
                    safety_out.fts_active or not safety_out.propulsion_armed or depleted
                )
                if callable(step_with_surfaces):
                    next_state, prop_now, surfaces_now = step_with_surfaces(
                        command=safe_cmd, propulsion_disabled=propulsion_off
                    )
                else:
                    next_state = self._physics.step(
                        command=safe_cmd, propulsion_disabled=propulsion_off
                    )
                    prop_now = self._physics.read_propulsion()
                    surfaces_now = self._physics.read_control_surfaces()
                step_dt = max(0.0, next_state.sim_time_s - prev_state.sim_time_s)
                batch_sim_dt += step_dt

                if prop_now.propellant_mass_kg <= 0.0 and armed:
                    armed = False
                    with self._control_lock:
                        self._propulsion_armed = False

                landing_event = self._landing_monitor.update(next_state, surfaces_now)
                if landing_event is not None:
                    self._record_landing_event(landing_event)
                next_step_wall += dt

            self._perf_monitor.record_physics_batch(time.monotonic(), batch_sim_dt, substeps)
            if now_mono - next_step_wall > dt * max_substeps:
                next_step_wall = now_mono

            if (
                now_mono - last_telemetry_wall >= telemetry_period
                and safety_out is not None
                and mode_out is not None
            ):
                propulsion = prop_now
                aerothermal = self._physics.read_aerothermal()
                surfaces = (
                    surfaces_now
                    if surfaces_now is not None
                    else self._physics.read_control_surfaces()
                )
                imu = self._physics.read_imu()
                radar = self._physics.read_radar_altimeter()
                bus_sample = self._avionics_bus.evaluate(
                    propulsion_armed=safety_out.propulsion_armed,
                    propulsion=propulsion,
                )
                phase = self._derive_reentry_phase(
                    mode=mode_out,
                    agl_m=next_state.agl_m,
                    vz_mps=next_state.twist.linear.z,
                    throttle=propulsion.throttle,
                    legs_state=surfaces.legs_state,
                )
                self._telemetry_seq += 1
                with self._mailbox_lock:
                    fiducials_snapshot = self._latest_fiducials

                snapshot = TelemetrySnapshot(
                    run_id=run_id,
                    seq=self._telemetry_seq,
                    sim_time_s=next_state.sim_time_s,
                    wall_time_ms=_wall_time_ms(),
                    mode=mode_out,
                    reentry_phase=phase,
                    recording=self._recorder.is_recording,
                    booster=next_state,
                    propulsion=propulsion,
                    aerothermal=aerothermal,
                    surfaces=surfaces,
                    imu=imu,
                    radar_altimeter=radar,
                    avionics_bus=bus_sample,
                    command_applied=safe_cmd,
                    safety=safety_out,
                    fiducial_detections=fiducials_snapshot,
                    last_landing=self._landing_monitor.last_landing,
                    performance=self._perf_monitor.snapshot(now_mono),
                    ocean_deck=self._physics.read_ocean_deck(),
                )
                self._record_edge_events(snapshot)
                self._recorder.record_sample(snapshot)
                with self._mailbox_lock:
                    self._latest_telemetry = snapshot
                    self._telemetry_cond.notify_all()
                last_telemetry_wall = now_mono

            sleep_s = next_step_wall - time.monotonic()
            if sleep_s > 0.0:
                self._stop_event.wait(timeout=sleep_s)

    def _run_camera_loop(self) -> None:
        """Dedicated offscreen OSMesa camera + OpenCV vision loop with adaptive JPEG quality."""
        base_period = 1.0 / self._config.simulation.timing.camera_rate_hz
        target_q = self._config.simulation.transport.jpeg_quality
        while not self._stop_event.is_set():
            if (
                self._lazy_cameras
                and self._camera_demand_count == 0
                and not self._recorder.is_recording
            ):
                self._camera_active_event.wait(timeout=0.25)
                continue
            tick_start = time.monotonic()
            state_now = self._physics.read_booster_state()
            self._capture_cameras_internal(state_now.sim_time_s, agl_m=state_now.agl_m)
            elapsed = time.monotonic() - tick_start

            # Adaptive JPEG quality controller: dial down quality smoothly if OSMesa saturates
            # CPU budget (>80% of camera frame period) and recover when headroom returns.
            set_q = getattr(self._vision, "set_adaptive_jpeg_quality", None)
            if callable(set_q):
                if elapsed > base_period * 0.85:
                    target_q = max(50, target_q - 4)
                elif elapsed < base_period * 0.45:
                    target_q = min(self._config.simulation.transport.jpeg_quality, target_q + 2)
                set_q(target_q)
                self._perf_monitor.set_stream_diagnostics(jpeg_quality=target_q)

            sleep_s = base_period - elapsed
            if sleep_s > 0.0:
                self._stop_event.wait(timeout=sleep_s)

    def _process_pending_controls(self) -> None:
        """Apply queued reset or recording-toggle commands safely on the physics thread."""
        with self._control_lock:
            pending_reset = self._pending_reset
            self._pending_reset = None
            pending_spawn = self._pending_spawn
            self._pending_spawn = None
            pending_rec = self._pending_recording_toggle
            self._pending_recording_toggle = None

        if pending_reset is not None:
            seed, auto_record = pending_reset
            if self._recorder.is_recording:
                self._recorder.record_event(
                    AuditEvent(
                        sim_time_s=self._physics.read_booster_state().sim_time_s,
                        wall_time_ms=_wall_time_ms(),
                        event_type=EventType.EPISODE_STOPPED,
                        message="Recording stopped due to simulation reset.",
                    )
                )
                summary = self._recorder.finalize_episode()
                with self._mailbox_lock:
                    self._last_saved_summary = summary

            self._physics.reset(seed)
            self._landing_monitor.reset()
            self._perf_monitor.reset()
            self._telemetry_seq = 0
            self._camera_seq = 0
            self._prev_corridor_clamped = False
            self._prev_vision_locked = False
            self._prev_propellant_low = False
            self._prev_propellant_depleted = False
            self._prev_plasma_blackout = False
            self._prev_tps_overheat = False
            self._running_max_q_kpa = 0.0
            self._max_q_reported = False
            if auto_record:
                self._start_recording_internal(sim_time_s=0.0)
                self._recorder.record_event(
                    AuditEvent(
                        sim_time_s=0.0,
                        wall_time_ms=_wall_time_ms(),
                        event_type=EventType.EPISODE_RESET,
                        message="Booster simulation reset with recording enabled.",
                        payload={"seed": seed},
                    )
                )
            self._publish_initial_state(include_cameras=False)

        if pending_spawn is not None:
            pos_xyz, vel_xyz, pitch_rad, legs_deployed, _armed, prop_kg = pending_spawn
            self._physics.reset(self._seed)
            self._physics.set_initial_flight_state(
                position_xyz=pos_xyz,
                velocity_xyz=vel_xyz,
                pitch_rad=pitch_rad,
                legs_deployed=legs_deployed,
                propellant_kg=prop_kg,
            )
            with self._control_lock:
                desired_sas = self._sas_mode
            self._physics.set_sas_mode(desired_sas)
            self._landing_monitor.reset()
            self._perf_monitor.reset()
            self._telemetry_seq = 0
            self._camera_seq = 0
            self._prev_corridor_clamped = False
            self._prev_vision_locked = False
            self._prev_propellant_low = False
            self._prev_propellant_depleted = False
            self._prev_plasma_blackout = False
            self._prev_tps_overheat = False
            self._running_max_q_kpa = 0.0
            self._max_q_reported = False
            self._publish_initial_state(include_cameras=False)

        if pending_rec is not None:
            sim_time_s = self._physics.read_booster_state().sim_time_s
            if pending_rec and not self._recorder.is_recording:
                with self._control_lock:
                    self._run_id = _generate_run_id(self._config.mission.name, self._seed)
                self._start_recording_internal(sim_time_s=sim_time_s)
            elif not pending_rec and self._recorder.is_recording:
                self._recorder.record_event(
                    AuditEvent(
                        sim_time_s=sim_time_s,
                        wall_time_ms=_wall_time_ms(),
                        event_type=EventType.EPISODE_STOPPED,
                        message="Flight Data Recorder stopped by operator.",
                    )
                )
                summary = self._recorder.finalize_episode()
                with self._mailbox_lock:
                    self._last_saved_summary = summary

    def _start_recording_internal(self, sim_time_s: float) -> None:
        """Start a new Flight Data Recorder episode buffer."""
        metadata = EpisodeMetadata(
            run_id=self._run_id,
            schema_version=self._config.simulation.schema_version,
            mission_name=self._config.mission.name,
            seed=self._seed,
            config_hash=self._config.config_hash,
            created_at_utc=_utc_now_iso(),
        )
        self._recorder.start_episode(metadata)
        self._camera_active_event.set()
        self._recorder.record_event(
            AuditEvent(
                sim_time_s=sim_time_s,
                wall_time_ms=_wall_time_ms(),
                event_type=EventType.EPISODE_STARTED,
                message="Booster Flight Data Recorder started.",
                payload={"seed": self._seed, "mission": self._config.mission.name},
            )
        )

    def _capture_cameras_internal(
        self, sim_time_s: float, agl_m: float | None = None
    ) -> CameraBundle:
        """Render `interstage_cam` every tick and `belly_cam` pad vision at configured stride."""
        stride = self._config.simulation.timing.belly_camera_stride
        should_render_belly = (
            self._cached_belly_frame is None or self._camera_seq % stride == 0
        )
        # ArUco markers on LZ-1 are physically sub-pixel above 2.5 km AGL; skip CV work
        in_optical_range = agl_m is None or agl_m <= 2500.0
        aero = self._physics.read_aerothermal()
        plasma_idx = aero.plasma_index
        heat_flux = aero.heat_flux_kwpm2

        render_batch = getattr(self._physics, "render_cameras_batch", None)
        encode_arr = getattr(self._vision, "encode_jpeg_array", None)
        detect_arr = getattr(self._vision, "detect_and_encode_jpeg_array", None)

        if callable(render_batch) and callable(encode_arr) and callable(detect_arr):
            (inter_rgb, iw, ih), belly_pack = render_batch(include_belly=should_render_belly)
            if should_render_belly and belly_pack is not None:
                belly_rgb, bw, bh = belly_pack
                # OpenCV JPEG encoding & ArUco detection release the GIL -> run in parallel
                inter_fut = self._vision_pool.submit(
                    encode_arr, inter_rgb, plasma_idx, heat_flux, CameraId.INTERSTAGE
                )
                detections, belly_jpeg = detect_arr(
                    belly_rgb, in_optical_range, plasma_idx, heat_flux
                )
                inter_jpeg = inter_fut.result()
                belly_frame = CameraFrame(
                    camera_id=CameraId.BELLY,
                    width_px=bw,
                    height_px=bh,
                    jpeg_bytes=belly_jpeg,
                    sim_time_s=sim_time_s,
                )
                self._cached_belly_frame = belly_frame
            else:
                inter_jpeg = encode_arr(inter_rgb, plasma_idx, heat_flux, CameraId.INTERSTAGE)
                assert self._cached_belly_frame is not None
                belly_frame = self._cached_belly_frame
                with self._mailbox_lock:
                    detections = self._latest_fiducials
        else:
            inter_rgb_bytes, iw, ih = self._physics.render_camera_rgb(CameraId.INTERSTAGE)
            inter_jpeg = self._vision.encode_jpeg(inter_rgb_bytes, iw, ih)
            if should_render_belly:
                belly_rgb_bytes, bw, bh = self._physics.render_camera_rgb(CameraId.BELLY)
                detections, belly_jpeg = self._vision.detect_and_encode_jpeg(
                    belly_rgb_bytes, bw, bh
                )
                belly_frame = CameraFrame(
                    camera_id=CameraId.BELLY,
                    width_px=bw,
                    height_px=bh,
                    jpeg_bytes=belly_jpeg,
                    sim_time_s=sim_time_s,
                )
                self._cached_belly_frame = belly_frame
            else:
                assert self._cached_belly_frame is not None
                belly_frame = self._cached_belly_frame
                with self._mailbox_lock:
                    detections = self._latest_fiducials

        self._camera_seq += 1
        self._perf_monitor.record_camera_frame(time.monotonic())
        with self._control_lock:
            run_id = self._run_id

        bundle = CameraBundle(
            run_id=run_id,
            seq=self._camera_seq,
            sim_time_s=sim_time_s,
            interstage=CameraFrame(
                camera_id=CameraId.INTERSTAGE,
                width_px=iw,
                height_px=ih,
                jpeg_bytes=inter_jpeg,
                sim_time_s=sim_time_s,
            ),
            belly=belly_frame,
            fiducial_detections=detections,
        )
        with self._mailbox_lock:
            self._latest_fiducials = detections
            self._latest_cameras = bundle
            self._camera_cond.notify_all()
        return bundle

    def _record_landing_event(self, quality: LandingQuality) -> None:
        """Emit a structured SOFT_LANDING, HARD_LANDING, or TIP_OVER event on touchdown."""
        if quality.classification == EventType.SOFT_LANDING.value:
            ev_type = EventType.SOFT_LANDING
        elif quality.classification == EventType.TIP_OVER.value:
            ev_type = EventType.TIP_OVER
        else:
            ev_type = EventType.HARD_LANDING
        zone_label = "on LZ-1" if quality.on_pad else "off LZ-1"
        self._recorder.record_event(
            AuditEvent(
                sim_time_s=quality.sim_time_s,
                wall_time_ms=_wall_time_ms(),
                event_type=ev_type,
                message=(
                    f"{quality.classification} ({zone_label}): "
                    f"vz={quality.impact_vz_mps:.2f} m/s, "
                    f"tilt={quality.tilt_deg:.1f} deg, "
                    f"err={quality.landing_error_m:.2f} m."
                ),
                payload={
                    "classification": quality.classification,
                    "impact_vz_mps": quality.impact_vz_mps,
                    "tilt_deg": quality.tilt_deg,
                    "landing_error_m": quality.landing_error_m,
                    "on_pad": quality.on_pad,
                },
            )
        )

    def _record_edge_events(self, snapshot: TelemetrySnapshot) -> None:
        """Record edge-triggered corridor, propellant, and pad-vision lock audit events."""
        if snapshot.safety.corridor_clamped and not self._prev_corridor_clamped:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.CORRIDOR_CLAMPED,
                    message="Booster command clamped by range-corridor geofence.",
                    payload={
                        "x": round(snapshot.booster.pose.position.x, 2),
                        "y": round(snapshot.booster.pose.position.y, 2),
                        "agl_m": round(snapshot.booster.agl_m, 2),
                    },
                )
            )
        self._prev_corridor_clamped = snapshot.safety.corridor_clamped

        low_prop = snapshot.avionics_bus.low_propellant_warning
        if low_prop and not self._prev_propellant_low:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.PROPELLANT_LOW,
                    message="LOX/RP-1 propellant reserve dropped below warning threshold.",
                    payload={"propellant_pct": snapshot.propulsion.propellant_pct},
                )
            )
        self._prev_propellant_low = low_prop

        depleted = snapshot.safety.propellant_depleted
        if depleted and not self._prev_propellant_depleted:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.PROPELLANT_DEPLETED,
                    message="LOX/RP-1 propellant exhausted (MECO flameout).",
                )
            )
        self._prev_propellant_depleted = depleted

        vision_locked = len(snapshot.fiducial_detections) > 0
        if vision_locked and not self._prev_vision_locked:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.PAD_VISION_LOCKED,
                    message="Belly camera acquired LZ-1 pad fiducials.",
                    payload={"count": len(snapshot.fiducial_detections)},
                )
            )
        elif not vision_locked and self._prev_vision_locked:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.PAD_VISION_LOST,
                    message="Belly camera lost LZ-1 fiducial lock.",
                )
            )
        self._prev_vision_locked = vision_locked

        # Aerothermal & Plasma Sheath audit events (Phase 1)
        aero = snapshot.aerothermal
        if aero.dynamic_pressure_kpa > self._running_max_q_kpa:
            self._running_max_q_kpa = aero.dynamic_pressure_kpa
        elif (
            not self._max_q_reported
            and self._running_max_q_kpa >= 5.0
            and aero.dynamic_pressure_kpa < 0.95 * self._running_max_q_kpa
        ):
            self._max_q_reported = True
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.MAX_Q_REACHED,
                    message=(
                        f"Max-Q aerodynamic peak passed: "
                        f"{self._running_max_q_kpa:.1f} kPa at Mach {aero.mach:.2f}."
                    ),
                    payload={
                        "max_q_kpa": round(self._running_max_q_kpa, 2),
                        "mach": round(aero.mach, 2),
                        "altitude_m": round(snapshot.booster.pose.position.z, 1),
                    },
                )
            )

        blackout = aero.plasma_blackout
        if blackout and not self._prev_plasma_blackout:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.PLASMA_BLACKOUT_ENTERED,
                    message=(
                        f"RF/GPS blackout entered: f_p={aero.plasma_frequency_ghz:.2f} GHz "
                        f">= 1.58 GHz at Mach {aero.mach:.2f}."
                    ),
                    payload={
                        "plasma_frequency_ghz": round(aero.plasma_frequency_ghz, 3),
                        "mach": round(aero.mach, 2),
                        "altitude_m": round(snapshot.booster.pose.position.z, 1),
                        "heat_flux_kwpm2": round(aero.heat_flux_kwpm2, 2),
                    },
                )
            )
        elif not blackout and self._prev_plasma_blackout:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.PLASMA_BLACKOUT_CLEARED,
                    message=(
                        f"RF/GPS blackout cleared: f_p={aero.plasma_frequency_ghz:.2f} GHz "
                        f"at Mach {aero.mach:.2f}."
                    ),
                    payload={
                        "plasma_frequency_ghz": round(aero.plasma_frequency_ghz, 3),
                        "mach": round(aero.mach, 2),
                        "altitude_m": round(snapshot.booster.pose.position.z, 1),
                    },
                )
            )
        self._prev_plasma_blackout = blackout

        tps_warn_threshold = self._config.atmosphere.aerothermal_plasma.tps_max_safe_temp_k * 0.85
        tps_overheat = aero.tps_temp_k >= tps_warn_threshold
        if tps_overheat and not self._prev_tps_overheat:
            self._recorder.record_event(
                AuditEvent(
                    sim_time_s=snapshot.sim_time_s,
                    wall_time_ms=snapshot.wall_time_ms,
                    event_type=EventType.TPS_OVERHEAT_WARNING,
                    message=(
                        f"Octaweb TPS temperature exceeded warning threshold: "
                        f"{aero.tps_temp_k:.0f} K."
                    ),
                    payload={
                        "tps_temp_k": round(aero.tps_temp_k, 1),
                        "warning_threshold_k": round(tps_warn_threshold, 1),
                        "heat_flux_kwpm2": round(aero.heat_flux_kwpm2, 2),
                    },
                )
            )
        self._prev_tps_overheat = tps_overheat
