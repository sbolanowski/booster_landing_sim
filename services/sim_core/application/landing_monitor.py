"""Application-layer 4-leg booster touchdown detector and landing quality evaluator."""

from __future__ import annotations

import math
from typing import Final

from sim_core.config.models import LandingPadConfig, LandingQualityConfig
from sim_core.domain.entities import BoosterState, ControlSurfacesTelemetry, LandingQuality
from sim_core.domain.enums import EventType, LegDeploymentState

_RADIANS_TO_DEGREES: Final[float] = 180.0 / math.pi
_DESCENT_DECAY_ALPHA: Final[float] = 0.2


class LandingQualityMonitor:
    """Evaluates booster 4-leg touchdown vertical speed, upright tilt, and LZ-1 radial error."""

    def __init__(
        self,
        landing_config: LandingQualityConfig,
        pad_config: LandingPadConfig,
    ) -> None:
        """Initialize the landing monitor with typed landing and LZ-1 pad configs."""
        self._landing = landing_config
        self._pad = pad_config
        self._was_airborne: bool = False
        self._recent_descent_vz_mps: float = 0.0
        self._last_landing: LandingQuality | None = None

    @property
    def last_landing(self) -> LandingQuality | None:
        """Return the most recent landing quality assessment, or None if not yet landed."""
        return self._last_landing

    def reset(self) -> None:
        """Clear airborne latch and last landing summary on simulation reset."""
        self._was_airborne = False
        self._recent_descent_vz_mps = 0.0
        self._last_landing = None

    def update(
        self,
        state: BoosterState,
        surfaces: ControlSurfacesTelemetry,
    ) -> LandingQuality | None:
        """Observe booster state & 4-leg contacts and emit `LandingQuality` on touchdown."""
        agl_m = state.agl_m
        downward_speed = max(0.0, -state.twist.linear.z)

        if agl_m >= self._landing.airborne_agl_m:
            self._was_airborne = True

        if self._was_airborne:
            if downward_speed > self._recent_descent_vz_mps:
                self._recent_descent_vz_mps = downward_speed
            else:
                self._recent_descent_vz_mps += _DESCENT_DECAY_ALPHA * (
                    downward_speed - self._recent_descent_vz_mps
                )

            touched_down = agl_m <= self._landing.touchdown_agl_m or any(surfaces.leg_contacts)
            if touched_down:
                impact_vz = round(max(downward_speed, self._recent_descent_vz_mps), 3)
                lateral_v = state.twist.linear.horizontal_norm()
                tilt_deg = round(
                    state.pose.orientation.tilt_from_vertical_rad() * _RADIANS_TO_DEGREES, 2
                )
                pad_cx, pad_cy, _ = self._pad.center_m
                radial_error_m = round(
                    math.hypot(state.pose.position.x - pad_cx, state.pose.position.y - pad_cy),
                    3,
                )
                on_pad = radial_error_m <= self._pad.landing_tolerance_radius_m
                legs_locked = surfaces.legs_state is LegDeploymentState.LOCKED

                if tilt_deg > self._landing.max_safe_tilt_deg or not legs_locked:
                    classification = EventType.TIP_OVER.value
                elif surfaces.crush_core_tripped:
                    classification = EventType.CRUSH_CORE_TRIPPED.value
                elif (
                    impact_vz <= self._landing.soft_landing_max_vz_mps
                    and lateral_v <= self._landing.soft_landing_max_vz_mps
                ):
                    classification = EventType.SOFT_LANDING.value
                else:
                    classification = EventType.HARD_LANDING.value

                quality = LandingQuality(
                    classification=classification,
                    impact_vz_mps=impact_vz,
                    tilt_deg=tilt_deg,
                    landing_error_m=radial_error_m,
                    on_pad=on_pad,
                    legs_locked=legs_locked,
                    sim_time_s=round(state.sim_time_s, 4),
                )
                self._was_airborne = False
                self._recent_descent_vz_mps = 0.0
                self._last_landing = quality
                return quality

        return None
