"""Unit tests for pure Falcon booster domain entities, value objects, math, and layer isolation."""

from __future__ import annotations

import ast
import math
from pathlib import Path

import pytest

from sim_core.domain import (
    AeroThermalTelemetry,
    BoosterCommand,
    BoosterState,
    CameraFrame,
    CameraId,
    ControlSurfacesTelemetry,
    DomainValidationError,
    EulerAngles,
    LegDeploymentState,
    PadFiducialDetection,
    Pose3D,
    PropulsionTelemetry,
    RadarAltimeterSample,
    Twist3D,
    Vector3,
)

FORBIDDEN_DOMAIN_IMPORTS = frozenset(
    {
        "mujoco",
        "cv2",
        "numpy",
        "scipy",
        "cvxpy",
        "torch",
        "onnxruntime",
        "gymnasium",
        "fastapi",
        "pydantic",
        "pyarrow",
        "yaml",
        "mlflow",
        "uvicorn",
        "httpx",
        "PIL",
    }
)


def test_vector3_norms_and_finite_validation() -> None:
    """Vector3 computes accurate 3D and XY norms and rejects non-finite values."""
    vec = Vector3(x=3.0, y=4.0, z=12.0)
    assert vec.horizontal_norm() == pytest.approx(5.0)
    assert vec.norm() == pytest.approx(13.0)

    with pytest.raises(DomainValidationError):
        Vector3(x=float("nan"), y=0.0, z=0.0)


def test_euler_from_quaternion_and_tilt_from_vertical() -> None:
    """Quaternion conversion and booster vertical tilt angle calculation are accurate."""
    identity = EulerAngles.from_quaternion_wxyz(1.0, 0.0, 0.0, 0.0)
    assert identity.roll == pytest.approx(0.0)
    assert identity.pitch == pytest.approx(0.0)
    assert identity.yaw == pytest.approx(0.0)
    assert identity.tilt_from_vertical_rad() == pytest.approx(0.0)

    tilted = EulerAngles(roll=0.0, pitch=0.15, yaw=1.2)
    assert tilted.tilt_from_vertical_rad() == pytest.approx(0.15, abs=1e-6)


def test_booster_command_body_to_world_rotation() -> None:
    """Body dorsal (+X) velocity rotates into World +Y when yaw is +90 degrees."""
    cmd = BoosterCommand(vx_mps=8.0, vy_mps=0.0, vz_mps=-2.5, yaw_rate_radps=0.0)
    world_vel = cmd.to_world_linear_velocity(yaw_rad=math.pi / 2.0)

    assert world_vel.x == pytest.approx(0.0, abs=1e-6)
    assert world_vel.y == pytest.approx(8.0, abs=1e-6)
    assert world_vel.z == pytest.approx(-2.5, abs=1e-6)


def test_pad_fiducial_detection_validates_tier_and_four_corners() -> None:
    """PadFiducialDetection enforces MACRO/MICRO scale tiers and 4 pixel corners."""
    det = PadFiducialDetection(
        marker_id=5,
        tier="MICRO",
        center_px=(240.0, 180.0),
        corners_px=((230.0, 170.0), (250.0, 170.0), (250.0, 190.0), (230.0, 190.0)),
    )
    assert det.tier == "MICRO"

    with pytest.raises(DomainValidationError, match="tier"):
        PadFiducialDetection(
            marker_id=0,
            tier="INVALID",
            center_px=(0.0, 0.0),
            corners_px=((0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)),
        )


def test_propulsion_aerothermal_and_surfaces_invariants() -> None:
    """Aerospace telemetry entities validate physical ranges for mass, throttle, and legs."""
    prop = PropulsionTelemetry(
        total_mass_kg=26500.0,
        propellant_mass_kg=4300.0,
        propellant_pct=89.5,
        com_z_from_base_m=18.2,
        throttle=0.45,
        thrust_kn=380.2,
        isp_s=283.0,
        tvc_pitch_deg=1.4,
        tvc_yaw_deg=-0.8,
    )
    assert prop.thrust_kn == pytest.approx(380.2)

    with pytest.raises(DomainValidationError, match="throttle"):
        PropulsionTelemetry(
            total_mass_kg=25000.0,
            propellant_mass_kg=2800.0,
            propellant_pct=50.0,
            com_z_from_base_m=18.0,
            throttle=1.2,
            thrust_kn=900.0,
            isp_s=282.0,
            tvc_pitch_deg=0.0,
            tvc_yaw_deg=0.0,
        )

    with pytest.raises(DomainValidationError, match="plasma_index"):
        AeroThermalTelemetry(plasma_index=1.5)

    surfaces = ControlSurfacesTelemetry(
        grid_fins_deg=(4.0, -4.0, 2.0, -2.0),
        legs_state=LegDeploymentState.LOCKED,
        legs_deploy_progress=1.0,
        leg_contacts=(True, True, True, True),
    )
    assert all(surfaces.leg_contacts)


def test_booster_entity_invariants_reject_invalid_values() -> None:
    """Domain entities enforce non-negative timestamps, ranges, and image dimensions."""
    pose = Pose3D(position=Vector3(0.0, 0.0, 25.0), orientation=EulerAngles(0.0, 0.0, 0.0))
    twist = Twist3D(linear=Vector3(0.0, 0.0, 0.0), angular=Vector3(0.0, 0.0, 0.0))

    with pytest.raises(DomainValidationError):
        BoosterState(sim_time_s=-0.1, pose=pose, twist=twist)

    with pytest.raises(DomainValidationError):
        RadarAltimeterSample(distance_m=-1.0, valid=False)

    with pytest.raises(DomainValidationError):
        CameraFrame(
            camera_id=CameraId.INTERSTAGE,
            width_px=0,
            height_px=450,
            jpeg_bytes=b"",
            sim_time_s=0.0,
        )


def test_domain_layer_has_zero_forbidden_external_imports() -> None:
    """Enforce Clean Architecture: domain modules import only Python stdlib and domain."""
    domain_dir = Path(__file__).resolve().parents[2] / "services" / "sim_core" / "domain"
    for py_file in domain_dir.glob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    root_pkg = alias.name.split(".")[0]
                    assert root_pkg not in FORBIDDEN_DOMAIN_IMPORTS, (
                        f"Forbidden import '{alias.name}' in {py_file.name}"
                    )
            elif isinstance(node, ast.ImportFrom) and node.module:
                root_pkg = node.module.split(".")[0]
                assert root_pkg not in FORBIDDEN_DOMAIN_IMPORTS, (
                    f"Forbidden import '{node.module}' in {py_file.name}"
                )
                assert not node.module.startswith("sim_core.infrastructure")
                assert not node.module.startswith("sim_core.application")
