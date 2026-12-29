"""Strict bidirectional contract verification between Pydantic v2 schemas and TypeScript types."""

from __future__ import annotations

import re
from pathlib import Path

from pydantic import BaseModel

from api.schemas import (
    AeroThermalSchema,
    AuditEventSchema,
    AvionicsBusSchema,
    BoosterCommandRequest,
    CameraBundleSchema,
    CameraFrameSchema,
    ControlSurfacesSchema,
    EpisodeDetailResponse,
    EpisodeSummarySchema,
    HealthResponse,
    ImuSchema,
    LandingQualitySchema,
    OceanDeckSchema,
    PadFiducialSchema,
    PerformanceSchema,
    PoseSchema,
    PropulsionSchema,
    RadarAltimeterSchema,
    RangeSafetySchema,
    TelemetryFrameSchema,
    UpperStageSchema,
    VelocitySchema,
)
from sim_core.domain import (
    AeroThermalTelemetry,
    AvionicsBusSample,
    BoosterCommand,
    BoosterState,
    ControlSurfacesTelemetry,
    EulerAngles,
    FlightMode,
    ImuSample,
    LandingQuality,
    LegDeploymentState,
    PerformanceMetrics,
    Pose3D,
    PropulsionTelemetry,
    RadarAltimeterSample,
    RangeSafetyStatus,
    ReentryPhase,
    TelemetrySnapshot,
    Twist3D,
    Vector3,
)
from sim_core.interfaces.serialization import serialize_telemetry

_INTERFACE_HEADER_RE = re.compile(r"export\s+interface\s+(\w+)\s*\{")
_FIELD_LINE_RE = re.compile(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\??\s*:")

_CONTRACT_PAIRS: tuple[tuple[type[BaseModel], str], ...] = (
    (HealthResponse, "HealthResponse"),
    (BoosterCommandRequest, "BoosterCommandPayload"),
    (PoseSchema, "Pose3D"),
    (VelocitySchema, "Velocity3D"),
    (PropulsionSchema, "PropulsionData"),
    (AeroThermalSchema, "AeroThermalData"),
    (ControlSurfacesSchema, "ControlSurfacesData"),
    (ImuSchema, "ImuData"),
    (RadarAltimeterSchema, "RadarAltimeterData"),
    (RangeSafetySchema, "RangeSafetyFlags"),
    (AvionicsBusSchema, "AvionicsBusData"),
    (LandingQualitySchema, "LandingQualityData"),
    (PerformanceSchema, "PerformanceData"),
    (OceanDeckSchema, "OceanDeckData"),
    (UpperStageSchema, "UpperStageData"),
    (PadFiducialSchema, "PadFiducialSummary"),
    (TelemetryFrameSchema, "TelemetryFrame"),
    (CameraFrameSchema, "CameraFramePayload"),
    (CameraBundleSchema, "CameraBundle"),
    (EpisodeSummarySchema, "EpisodeSummary"),
    (AuditEventSchema, "AuditEvent"),
    (EpisodeDetailResponse, "EpisodeDetail"),
)


def _parse_ts_interface_fields(ts_source: str) -> dict[str, set[str]]:
    """Extract top-level field names for every exported TypeScript interface in `contracts.ts`."""
    interfaces: dict[str, set[str]] = {}
    lines = ts_source.splitlines()
    idx = 0
    while idx < len(lines):
        header_match = _INTERFACE_HEADER_RE.search(lines[idx])
        if not header_match:
            idx += 1
            continue
        iface_name = header_match.group(1)
        depth = lines[idx].count("{") - lines[idx].count("}")
        fields: set[str] = set()
        idx += 1
        while idx < len(lines) and depth > 0:
            line = lines[idx]
            if depth == 1:
                field_match = _FIELD_LINE_RE.match(line)
                if field_match:
                    fields.add(field_match.group(1))
            depth += line.count("{") - line.count("}")
            idx += 1
        interfaces[iface_name] = fields
    return interfaces


def test_pydantic_and_typescript_interfaces_are_bidirectionally_in_sync() -> None:
    """Assert exact field-set equality across all 20 Pydantic <-> TypeScript aerospace contracts."""
    ts_path = Path(__file__).resolve().parents[2] / "services" / "web" / "lib" / "contracts.ts"
    ts_interfaces = _parse_ts_interface_fields(ts_path.read_text(encoding="utf-8"))

    for model, ts_name in _CONTRACT_PAIRS:
        assert ts_name in ts_interfaces, (
            f"TypeScript interface '{ts_name}' for {model.__name__} missing in contracts.ts"
        )
        pydantic_fields = set(model.model_fields.keys())
        ts_fields = ts_interfaces[ts_name]

        missing_in_ts = pydantic_fields - ts_fields
        extra_in_ts = ts_fields - pydantic_fields
        assert not missing_in_ts and not extra_in_ts, (
            f"Schema drift between {model.__name__} and TS '{ts_name}': "
            f"missing_in_ts={sorted(missing_in_ts)}, extra_in_ts={sorted(extra_in_ts)}"
        )


def test_serialized_booster_telemetry_validates_against_pydantic_schema() -> None:
    """Ensure `serialize_telemetry` output validates cleanly against `TelemetryFrameSchema`."""
    snapshot = TelemetrySnapshot(
        run_id="contract_check",
        seq=1,
        sim_time_s=2.5,
        wall_time_ms=1_700_000_000_000,
        mode=FlightMode.TESTBENCH,
        reentry_phase=ReentryPhase.LEG_DEPLOY_TERMINAL,
        recording=True,
        booster=BoosterState(
            sim_time_s=2.5,
            pose=Pose3D(
                position=Vector3(0.4, -0.2, 35.0),
                orientation=EulerAngles(0.01, -0.02, 0.1),
            ),
            twist=Twist3D(linear=Vector3(0.2, 0.0, -1.4), angular=Vector3(0.0, 0.0, 0.02)),
            agl_m=10.35,
        ),
        propulsion=PropulsionTelemetry(
            total_mass_kg=26500.0,
            propellant_mass_kg=4300.0,
            propellant_pct=89.6,
            com_z_from_base_m=18.2,
            throttle=0.38,
            thrust_kn=321.1,
            isp_s=282.5,
            tvc_pitch_deg=0.9,
            tvc_yaw_deg=-0.4,
        ),
        aerothermal=AeroThermalTelemetry(
            mach=0.05,
            dynamic_pressure_kpa=0.18,
            heat_flux_kwpm2=0.02,
            tps_temp_k=293.4,
            plasma_index=0.0,
            plasma_blackout=False,
            g_load_axial=1.22,
        ),
        surfaces=ControlSurfacesTelemetry(
            grid_fins_deg=(2.1, -2.1, 0.8, -0.8),
            legs_state=LegDeploymentState.LOCKED,
            legs_deploy_progress=1.0,
            leg_contacts=(False, False, False, False),
        ),
        imu=ImuSample(
            linear_acceleration=Vector3(0.0, 0.0, 11.9),
            angular_velocity=Vector3(0.0, 0.0, 0.02),
        ),
        radar_altimeter=RadarAltimeterSample(distance_m=14.6, valid=True),
        avionics_bus=AvionicsBusSample(
            bus_voltage_v=28.1,
            bus_current_a=15.4,
            propellant_pct=89.6,
            low_propellant_warning=False,
            critical_propellant=False,
        ),
        command_applied=BoosterCommand(vx_mps=0.2, vy_mps=0.0, vz_mps=-1.4, yaw_rate_radps=0.02),
        safety=RangeSafetyStatus(
            fts_active=False,
            corridor_clamped=False,
            deadman_expired=False,
            propellant_depleted=False,
            propulsion_armed=True,
        ),
        last_landing=LandingQuality(
            classification="SOFT_LANDING",
            impact_vz_mps=1.15,
            tilt_deg=0.8,
            landing_error_m=0.62,
            on_pad=True,
            legs_locked=True,
            sim_time_s=2.4,
        ),
        performance=PerformanceMetrics(sim_rtf=1.0, physics_hz=200.0, camera_fps=12.0),
    )

    payload = serialize_telemetry(snapshot)
    validated = TelemetryFrameSchema.model_validate(payload)
    assert validated.performance.physics_hz == 200.0
    assert validated.propulsion.thrust_kn == 321.1
    assert validated.last_landing is not None
    assert validated.last_landing.classification == "SOFT_LANDING"
