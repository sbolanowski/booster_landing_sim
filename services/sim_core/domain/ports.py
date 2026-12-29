"""Clean Architecture aerospace port definitions (Protocols) decoupled from frameworks."""

from __future__ import annotations

from typing import Protocol

from sim_core.domain.entities import (
    AeroThermalTelemetry,
    AuditEvent,
    BoosterState,
    ControlSurfacesTelemetry,
    EpisodeMetadata,
    EpisodeSummary,
    ImuSample,
    OceanDeckTelemetry,
    PropulsionTelemetry,
    RadarAltimeterSample,
    TelemetrySnapshot,
)
from sim_core.domain.enums import CameraId
from sim_core.domain.value_objects import BoosterCommand, PadFiducialDetection


class PhysicsEnginePort(Protocol):
    """Port abstracting the 6-DoF Falcon booster physics simulator and dual-camera renderer."""

    def reset(self, seed: int) -> BoosterState:
        """Reset booster state, propellant tanks, and legs deterministically using `seed`."""
        ...

    def step(self, command: BoosterCommand, propulsion_disabled: bool) -> BoosterState:
        """Advance 6-DoF booster physics, TVC, grid fins, legs, and mass depletion by one tick."""
        ...

    def set_legs_deployed(self, deployed: bool) -> None:
        """Command the 4 landing-leg actuators toward `LOCKED` (True) or `STOWED` (False)."""
        ...

    def set_grid_fins_deployed(self, deployed: bool) -> None:
        """Command the 4 titanium grid fins toward `DEPLOYED` (True) or `STOWED` (False)."""
        ...

    def set_attitude_override(self, enabled: bool) -> None:
        """Enable (True) unlimited 360-deg rate override or restore (False) 20-deg SAS limit."""
        ...

    def set_sas_mode(self, mode: str) -> None:
        """Set KSP-style SAS attitude hold target mode (e.g. STABILITY, PROGRADE, RETROGRADE)."""
        ...

    def set_engine_config(
        self, engine_config: int, engine_out_index: int | None = None
    ) -> None:
        """Configure active Merlin engine count (1/3/9) and optional engine-out fault index."""
        ...

    def set_environment(
        self,
        wind_east_mps: float,
        wind_north_mps: float,
        wind_shear_scale: float = 1.0,
        turbulence_intensity: float = 0.35,
        sea_state: float = 2.4,
        target_pad: str = "LZ-1",
    ) -> None:
        """Configure 3D wind shear, Dryden turbulence, Atlantic sea state, and target pad."""
        ...

    def read_ocean_deck(self) -> OceanDeckTelemetry:
        """Return instantaneous synchronized 6-DoF ASDS-01 ocean platform pose."""
        ...

    def set_initial_flight_state(
        self,
        position_xyz: tuple[float, float, float],
        velocity_xyz: tuple[float, float, float],
        pitch_rad: float = 0.0,
        legs_deployed: bool = False,
        propellant_kg: float | None = None,
        grid_fins_deployed: bool = True,
    ) -> BoosterState:
        """Place booster directly into an airborne initial condition (e.g. 1 km approach)."""
        ...

    def read_booster_state(self) -> BoosterState:
        """Return the current kinematic `BoosterState` without stepping physics."""
        ...

    def read_propulsion(self) -> PropulsionTelemetry:
        """Return instantaneous variable mass, propellant reserve, throttle, thrust, and TVC."""
        ...

    def read_aerothermal(self) -> AeroThermalTelemetry:
        """Return instantaneous Mach, dynamic pressure `q`, Sutton-Graves heat flux, and plasma."""
        ...

    def read_control_surfaces(self) -> ControlSurfacesTelemetry:
        """Return instantaneous 4 Grid-Fin deflections, Leg deployment state, and foot contacts."""
        ...

    def read_imu(self) -> ImuSample:
        """Read the latest simulated 6-axis IMU sample in Booster Body frame."""
        ...

    def read_radar_altimeter(self) -> RadarAltimeterSample:
        """Read the latest downward belly radar altimeter slant-range sample."""
        ...

    def render_camera_rgb(self, camera_id: CameraId) -> tuple[bytes, int, int]:
        """Render an uncompressed RGB24 buffer from `INTERSTAGE` or `BELLY` camera."""
        ...

    def close(self) -> None:
        """Release offscreen OpenGL/OSMesa renderer resources."""
        ...


class PadVisionPort(Protocol):
    """Port abstracting multi-scale LZ-1 landing-pad fiducial detection and JPEG encoding."""

    def encode_jpeg(self, rgb_bytes: bytes, width_px: int, height_px: int) -> bytes:
        """Encode raw RGB24 bytes into a JPEG payload."""
        ...

    def detect_and_encode_jpeg(
        self, rgb_bytes: bytes, width_px: int, height_px: int
    ) -> tuple[tuple[PadFiducialDetection, ...], bytes]:
        """Detect nested macro/micro LZ-1 fiducials in `belly_cam` and encode clean JPEG."""
        ...


class EpisodeRecorderPort(Protocol):
    """Port abstracting persistent Flight Data Recorder storage."""

    def start_episode(self, metadata: EpisodeMetadata) -> None:
        """Initialize buffers for a new recorded reentry/landing episode."""
        ...

    def record_sample(self, snapshot: TelemetrySnapshot) -> None:
        """Append a telemetry snapshot to the active flight recording."""
        ...

    def record_event(self, event: AuditEvent) -> None:
        """Append a discrete flight milestone event to `events.jsonl`."""
        ...

    def finalize_episode(self) -> EpisodeSummary:
        """Flush buffered Parquet/JSONL artifacts to storage and emit `EpisodeSummary`."""
        ...

    @property
    def is_recording(self) -> bool:
        """Return True while an episode recording session is active."""
        ...


class EpisodeReaderPort(Protocol):
    """Port abstracting read-only access to persisted Flight Data Recorder bundles."""

    def list_episodes(self) -> list[EpisodeSummary]:
        """Return all available recorded episode summaries sorted newest-first."""
        ...

    def load_episode(
        self, run_id: str, max_points: int
    ) -> tuple[EpisodeSummary, list[dict[str, object]], list[AuditEvent]]:
        """Load summary, telemetry rows, and audit events for a recorded episode."""
        ...
