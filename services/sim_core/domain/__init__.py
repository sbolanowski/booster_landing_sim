"""Pure aerospace domain layer (zero third-party imports) for BoosterLanding-Sim."""

from __future__ import annotations

from sim_core.domain.entities import (
    AeroThermalTelemetry,
    AuditEvent,
    AvionicsBusSample,
    BoosterState,
    CameraBundle,
    CameraFrame,
    ControlSurfacesTelemetry,
    EpisodeMetadata,
    EpisodeSummary,
    ImuSample,
    LandingQuality,
    OceanDeckTelemetry,
    PerformanceMetrics,
    PropulsionTelemetry,
    RadarAltimeterSample,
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
from sim_core.domain.exceptions import (
    DomainValidationError,
    EpisodeNotFoundError,
    SafetyViolationError,
)
from sim_core.domain.ports import (
    EpisodeReaderPort,
    EpisodeRecorderPort,
    PadVisionPort,
    PhysicsEnginePort,
)
from sim_core.domain.value_objects import (
    BoosterCommand,
    EulerAngles,
    PadFiducialDetection,
    Pose3D,
    RangeSafetyStatus,
    Twist3D,
    Vector3,
)

__all__ = [
    "AeroThermalTelemetry",
    "AuditEvent",
    "AvionicsBusSample",
    "BoosterCommand",
    "BoosterState",
    "CameraBundle",
    "CameraFrame",
    "CameraId",
    "ControlSurfacesTelemetry",
    "DomainValidationError",
    "EpisodeMetadata",
    "EpisodeNotFoundError",
    "EpisodeReaderPort",
    "EpisodeRecorderPort",
    "EpisodeSummary",
    "EulerAngles",
    "EventType",
    "FlightMode",
    "GridFinsDeploymentState",
    "ImuSample",
    "LandingQuality",
    "LegDeploymentState",
    "OceanDeckTelemetry",
    "PadFiducialDetection",
    "PadVisionPort",
    "PerformanceMetrics",
    "PhysicsEnginePort",
    "Pose3D",
    "PropulsionTelemetry",
    "RadarAltimeterSample",
    "RangeSafetyStatus",
    "ReentryPhase",
    "SafetyViolationError",
    "TelemetrySnapshot",
    "Twist3D",
    "Vector3",
]
