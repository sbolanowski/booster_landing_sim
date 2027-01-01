"""Canonical aerospace domain enumerations shared across application and adapters."""

from __future__ import annotations

from enum import StrEnum


class FlightMode(StrEnum):
    """High-level operational mode of the rocket booster flight computer."""

    DISARMED = "DISARMED"
    IDLE = "IDLE"
    TESTBENCH = "TESTBENCH"
    AUTONOMOUS = "AUTONOMOUS"
    FTS_ABORT = "FTS_ABORT"


class ReentryPhase(StrEnum):
    """Canonical flight regime of the Falcon-class first-stage reentry & landing profile."""

    TESTBENCH = "TESTBENCH"
    PRE_ENTRY = "PRE_ENTRY"
    ENTRY_BURN = "ENTRY_BURN"
    AERO_GLIDE = "AERO_GLIDE"
    LANDING_BURN_HOVERSLAM = "LANDING_BURN_HOVERSLAM"
    LEG_DEPLOY_TERMINAL = "LEG_DEPLOY_TERMINAL"
    TOUCHDOWN_LANDED = "TOUCHDOWN_LANDED"
    FTS_ABORT = "FTS_ABORT"


class LegDeploymentState(StrEnum):
    """Mechanical deployment state of the 4 shock-absorbing carbon-fiber landing legs."""

    STOWED = "STOWED"
    DEPLOYING = "DEPLOYING"
    LOCKED = "LOCKED"


class GridFinsDeploymentState(StrEnum):
    """Mechanical unfolding state of the 4 cast-titanium aerodynamic grid fins."""

    STOWED = "STOWED"
    DEPLOYING = "DEPLOYING"
    DEPLOYED = "DEPLOYED"


class CameraId(StrEnum):
    """Logical identifiers for onboard rocket booster cameras."""

    INTERSTAGE = "interstage"
    BELLY = "belly"


class EventType(StrEnum):
    """Structured flight-data-recorder audit event categories written to `events.jsonl`."""

    EPISODE_STARTED = "EPISODE_STARTED"
    EPISODE_STOPPED = "EPISODE_STOPPED"
    EPISODE_RESET = "EPISODE_RESET"
    PROPULSION_ARMED = "PROPULSION_ARMED"
    PROPULSION_DISARMED = "PROPULSION_DISARMED"
    ATTITUDE_OVERRIDE_ENABLED = "ATTITUDE_OVERRIDE_ENABLED"
    ATTITUDE_OVERRIDE_DISABLED = "ATTITUDE_OVERRIDE_DISABLED"
    PROPELLANT_LOW = "PROPELLANT_LOW"
    PROPELLANT_DEPLETED = "PROPELLANT_DEPLETED"
    FTS_TRIGGERED = "FTS_TRIGGERED"
    CORRIDOR_CLAMPED = "CORRIDOR_CLAMPED"
    LEGS_DEPLOYED = "LEGS_DEPLOYED"
    LEGS_STOWED = "LEGS_STOWED"
    GRID_FINS_DEPLOYED = "GRID_FINS_DEPLOYED"
    GRID_FINS_STOWED = "GRID_FINS_STOWED"
    SOFT_LANDING = "SOFT_LANDING"
    HARD_LANDING = "HARD_LANDING"
    CRUSH_CORE_TRIPPED = "CRUSH_CORE_TRIPPED"
    TIP_OVER = "TIP_OVER"
    ENGINE_OUT_FAULT = "ENGINE_OUT_FAULT"
    PAD_VISION_LOCKED = "PAD_VISION_LOCKED"
    PAD_VISION_LOST = "PAD_VISION_LOST"
    PHASE_TRANSITION = "PHASE_TRANSITION"
    MAX_Q_REACHED = "MAX_Q_REACHED"
    PLASMA_BLACKOUT_ENTERED = "PLASMA_BLACKOUT_ENTERED"
    PLASMA_BLACKOUT_CLEARED = "PLASMA_BLACKOUT_CLEARED"
    TPS_OVERHEAT_WARNING = "TPS_OVERHEAT_WARNING"
