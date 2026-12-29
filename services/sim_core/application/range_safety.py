"""Application-layer range safety controller enforcing corridor geofence, dead-man, and FTS."""

from __future__ import annotations

import math

from sim_core.config.models import CorridorGeofenceConfig, TestbenchControlConfig, TimingConfig
from sim_core.domain.entities import BoosterState
from sim_core.domain.enums import FlightMode
from sim_core.domain.value_objects import BoosterCommand, RangeSafetyStatus


def _clamp(value: float, low: float, high: float) -> float:
    """Clamp a float into the closed interval `[low, high]`."""
    return max(low, min(high, value))


class RangeSafetyController:
    """Evaluates and clamps booster flight commands against range corridor and FTS rules."""

    def __init__(
        self,
        control_config: TestbenchControlConfig,
        corridor_config: CorridorGeofenceConfig,
        timing_config: TimingConfig,
    ) -> None:
        """Initialize the range-safety controller with typed configuration bounds."""
        self._control = control_config
        self._corridor = corridor_config
        self._timing = timing_config

    def evaluate(
        self,
        requested: BoosterCommand,
        state: BoosterState,
        now_monotonic_s: float,
        last_command_monotonic_s: float,
        fts_active: bool,
        propulsion_armed: bool = True,
        propellant_depleted: bool = False,
        attitude_override: bool = False,
        sas_mode: str = "STABILITY",
    ) -> tuple[BoosterCommand, RangeSafetyStatus, FlightMode]:
        """Compute safe booster command, range-safety flags, and active flight mode."""
        if fts_active:
            return (
                BoosterCommand.zero(),
                RangeSafetyStatus(
                    fts_active=True,
                    corridor_clamped=False,
                    deadman_expired=False,
                    propellant_depleted=propellant_depleted,
                    propulsion_armed=False,
                    attitude_override=False,
                    sas_mode="STABILITY",
                ),
                FlightMode.FTS_ABORT,
            )

        if not propulsion_armed:
            return (
                BoosterCommand.zero(),
                RangeSafetyStatus(
                    fts_active=False,
                    corridor_clamped=False,
                    deadman_expired=False,
                    propellant_depleted=propellant_depleted,
                    propulsion_armed=False,
                    attitude_override=attitude_override,
                    sas_mode=sas_mode,
                ),
                FlightMode.DISARMED,
            )

        elapsed_since_cmd = now_monotonic_s - last_command_monotonic_s
        deadman_expired = elapsed_since_cmd > self._timing.command_deadman_timeout_s

        if deadman_expired:
            base_cmd = BoosterCommand.zero()
        else:
            base_cmd = BoosterCommand(
                vx_mps=_clamp(
                    requested.vx_mps,
                    -self._control.max_horizontal_vel_mps,
                    self._control.max_horizontal_vel_mps,
                ),
                vy_mps=_clamp(
                    requested.vy_mps,
                    -self._control.max_horizontal_vel_mps,
                    self._control.max_horizontal_vel_mps,
                ),
                vz_mps=_clamp(
                    requested.vz_mps,
                    -self._control.max_vertical_vel_mps,
                    self._control.max_vertical_vel_mps,
                ),
                yaw_rate_radps=_clamp(
                    requested.yaw_rate_radps,
                    -self._control.max_yaw_rate_radps,
                    self._control.max_yaw_rate_radps,
                ),
                throttle_cmd=_clamp(requested.throttle_cmd, 0.0, 1.0),
            )

        if propellant_depleted and (base_cmd.vz_mps > 0.0 or base_cmd.throttle_cmd > 0.0):
            base_cmd = BoosterCommand(
                vx_mps=base_cmd.vx_mps,
                vy_mps=base_cmd.vy_mps,
                vz_mps=0.0,
                yaw_rate_radps=base_cmd.yaw_rate_radps,
                throttle_cmd=0.0,
            )

        safe_cmd, corridor_clamped = self._apply_corridor_geofence(base_cmd, state)
        has_active_cmd = (
            abs(safe_cmd.vx_mps) > 0.0
            or abs(safe_cmd.vy_mps) > 0.0
            or abs(safe_cmd.vz_mps) > 0.0
            or abs(safe_cmd.yaw_rate_radps) > 0.0
            or safe_cmd.throttle_cmd > 0.0
        )
        mode = (
            FlightMode.TESTBENCH
            if ((not deadman_expired and has_active_cmd) or state.agl_m > 0.6)
            else FlightMode.IDLE
        )

        status = RangeSafetyStatus(
            fts_active=False,
            corridor_clamped=corridor_clamped,
            deadman_expired=deadman_expired,
            propellant_depleted=propellant_depleted,
            propulsion_armed=True,
            attitude_override=attitude_override,
            sas_mode=sas_mode,
        )
        return (safe_cmd, status, mode)

    def _apply_corridor_geofence(
        self, command: BoosterCommand, state: BoosterState
    ) -> tuple[BoosterCommand, bool]:
        """Zero outward velocity components when approaching range-corridor boundaries."""
        gf = self._corridor
        margin = gf.soft_margin_m
        pos = state.pose.position
        yaw = state.pose.orientation.yaw

        world_vel = command.to_world_linear_velocity(yaw_rad=yaw)
        wx, wy, wz = world_vel.x, world_vel.y, world_vel.z
        clamped = False

        if (pos.x >= gf.max_x_m - margin and wx > 0.0) or (
            pos.x <= gf.min_x_m + margin and wx < 0.0
        ):
            wx = 0.0
            clamped = True

        if (pos.y >= gf.max_y_m - margin and wy > 0.0) or (
            pos.y <= gf.min_y_m + margin and wy < 0.0
        ):
            wy = 0.0
            clamped = True

        if (pos.z >= gf.max_z_m - margin and wz > 0.0) or (state.agl_m <= gf.min_z_m and wz < 0.0):
            wz = 0.0
            clamped = True

        if not clamped:
            return (command, False)

        cos_yaw = math.cos(yaw)
        sin_yaw = math.sin(yaw)
        body_vx = wx * cos_yaw + wy * sin_yaw
        body_vy = -wx * sin_yaw + wy * cos_yaw

        return (
            BoosterCommand(
                vx_mps=body_vx,
                vy_mps=body_vy,
                vz_mps=wz,
                yaw_rate_radps=command.yaw_rate_radps,
                throttle_cmd=command.throttle_cmd,
            ),
            True,
        )
