"""Pure immutable aerospace domain value objects and coordinate-frame math utilities."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Final

from sim_core.domain.exceptions import DomainValidationError

_QUAT_GIMBAL_CLAMP: Final[float] = 1.0
_QUAT_TWO: Final[float] = 2.0
_EXPECTED_CORNER_COUNT: Final[int] = 4
_VALID_FIDUCIAL_TIERS: Final[frozenset[str]] = frozenset({"MACRO", "MICRO"})


def _assert_finite(value: float, name: str) -> None:
    """Ensure a numeric coordinate or measurement is finite."""
    if not math.isfinite(value):
        raise DomainValidationError(f"Field '{name}' must be finite, received {value}.")


@dataclass(frozen=True)
class Vector3:
    """Three-dimensional Cartesian vector in strict SI units."""

    x: float
    y: float
    z: float

    def __post_init__(self) -> None:
        """Validate that all components are finite."""
        _assert_finite(self.x, "x")
        _assert_finite(self.y, "y")
        _assert_finite(self.z, "z")

    def norm(self) -> float:
        """Compute Euclidean 3D L2 magnitude of the vector."""
        return math.sqrt(self.x * self.x + self.y * self.y + self.z * self.z)

    def horizontal_norm(self) -> float:
        """Compute planar XY magnitude of the vector."""
        return math.hypot(self.x, self.y)


@dataclass(frozen=True)
class EulerAngles:
    """Intrinsic ZYX (yaw-pitch-roll) orientation angles in radians."""

    roll: float
    pitch: float
    yaw: float

    def __post_init__(self) -> None:
        """Validate that all angles are finite."""
        _assert_finite(self.roll, "roll")
        _assert_finite(self.pitch, "pitch")
        _assert_finite(self.yaw, "yaw")

    def tilt_from_vertical_rad(self) -> float:
        """Compute total booster tilt angle away from upright `+Z_W` vertical in radians."""
        cos_tilt = math.cos(self.roll) * math.cos(self.pitch)
        return math.acos(max(-1.0, min(1.0, cos_tilt)))

    @classmethod
    def from_quaternion_wxyz(cls, w: float, x: float, y: float, z: float) -> EulerAngles:
        """Convert a unit quaternion `(w, x, y, z)` into intrinsic ZYX Euler angles."""
        for val, label in ((w, "w"), (x, "x"), (y, "y"), (z, "z")):
            _assert_finite(val, label)
        norm = math.sqrt(w * w + x * x + y * y + z * z)
        if norm == 0.0:
            raise DomainValidationError("Quaternion norm must be non-zero.")
        qw, qx, qy, qz = w / norm, x / norm, y / norm, z / norm

        sinr_cosp = _QUAT_TWO * (qw * qx + qy * qz)
        cosr_cosp = _QUAT_GIMBAL_CLAMP - _QUAT_TWO * (qx * qx + qy * qy)
        roll = math.atan2(sinr_cosp, cosr_cosp)

        sinp = _QUAT_TWO * (qw * qy - qz * qx)
        clamped_sinp = max(-_QUAT_GIMBAL_CLAMP, min(_QUAT_GIMBAL_CLAMP, sinp))
        pitch = math.asin(clamped_sinp)

        siny_cosp = _QUAT_TWO * (qw * qz + qx * qy)
        cosy_cosp = _QUAT_GIMBAL_CLAMP - _QUAT_TWO * (qy * qy + qz * qz)
        yaw = math.atan2(siny_cosp, cosy_cosp)

        return cls(roll=roll, pitch=pitch, yaw=yaw)


@dataclass(frozen=True)
class Pose3D:
    """Rigid-body 6-DoF pose in the World ENU frame (origin at LZ-1 surface datum)."""

    position: Vector3
    orientation: EulerAngles
    quaternion_wxyz: tuple[float, float, float, float] = (1.0, 0.0, 0.0, 0.0)


@dataclass(frozen=True)
class Twist3D:
    """Rigid-body 6-DoF velocity twist (`linear` in World ENU, `angular` in Booster Body)."""

    linear: Vector3
    angular: Vector3


@dataclass(frozen=True)
class BoosterCommand:
    """Booster testbench / guidance throttle, attitude-divert, and yaw-rate command.

    Attributes:
        vx_mps: Dorsal/downrange (`+X_B`) lateral divert setpoint in m/s.
        vy_mps: Lateral/crossrange (`+Y_B`) lateral divert setpoint in m/s.
        vz_mps: Optional vertical (`+Z_W`) climb-assist setpoint in m/s (0 = throttle/freefall).
        yaw_rate_radps: Roll/yaw axial angular rate setpoint around `+Z_B` in rad/s.
        throttle_cmd: Direct Merlin 1D main-engine throttle fraction in `[0.0, 1.0]`.
    """

    vx_mps: float = 0.0
    vy_mps: float = 0.0
    vz_mps: float = 0.0
    yaw_rate_radps: float = 0.0
    throttle_cmd: float = 0.0

    def __post_init__(self) -> None:
        """Validate all command components are finite and throttle is in `[0.0, 1.0]`."""
        _assert_finite(self.vx_mps, "vx_mps")
        _assert_finite(self.vy_mps, "vy_mps")
        _assert_finite(self.vz_mps, "vz_mps")
        _assert_finite(self.yaw_rate_radps, "yaw_rate_radps")
        _assert_finite(self.throttle_cmd, "throttle_cmd")
        if not 0.0 <= self.throttle_cmd <= 1.0:
            raise DomainValidationError(
                f"throttle_cmd must be within [0.0, 1.0], received {self.throttle_cmd}."
            )

    @classmethod
    def zero(cls) -> BoosterCommand:
        """Return a neutral engine-off zero command (pure gravity coast when airborne)."""
        return cls(vx_mps=0.0, vy_mps=0.0, vz_mps=0.0, yaw_rate_radps=0.0, throttle_cmd=0.0)

    def to_world_linear_velocity(self, yaw_rad: float) -> Vector3:
        """Rotate body-yaw planar velocity `(vx, vy)` into World ENU coordinates."""
        cos_yaw = math.cos(yaw_rad)
        sin_yaw = math.sin(yaw_rad)
        world_vx = self.vx_mps * cos_yaw - self.vy_mps * sin_yaw
        world_vy = self.vx_mps * sin_yaw + self.vy_mps * cos_yaw
        return Vector3(x=world_vx, y=world_vy, z=self.vz_mps)


@dataclass(frozen=True)
class RangeSafetyStatus:
    """Range-safety and Flight Termination System (FTS) envelope flags."""

    fts_active: bool
    corridor_clamped: bool
    deadman_expired: bool
    propellant_depleted: bool
    propulsion_armed: bool = False
    attitude_override: bool = False
    sas_mode: str = "STABILITY"


@dataclass(frozen=True)
class PadFiducialDetection:
    """Single nested macro or micro ArUco marker detected on Landing Zone LZ-1.

    Attributes:
        marker_id: Integer fiducial ID (`0-3` macro outer ring, `4-7` micro bullseye ring).
        tier: Scale tier (`"MACRO"` or `"MICRO"`).
        center_px: `(u, v)` centroid coordinates in `belly_cam` pixels.
        corners_px: Four `(u, v)` pixel corner coordinates ordered clockwise.
    """

    marker_id: int
    tier: str
    center_px: tuple[float, float]
    corners_px: tuple[tuple[float, float], ...]

    def __post_init__(self) -> None:
        """Validate marker ID, scale tier, and 4-corner pixel geometry."""
        if self.marker_id < 0:
            raise DomainValidationError("marker_id must be non-negative.")
        if self.tier not in _VALID_FIDUCIAL_TIERS:
            raise DomainValidationError(
                f"PadFiducialDetection.tier must be in {sorted(_VALID_FIDUCIAL_TIERS)}."
            )
        if len(self.corners_px) != _EXPECTED_CORNER_COUNT:
            raise DomainValidationError(
                f"PadFiducialDetection must contain exactly {_EXPECTED_CORNER_COUNT} corners."
            )
        _assert_finite(self.center_px[0], "center_px.u")
        _assert_finite(self.center_px[1], "center_px.v")
