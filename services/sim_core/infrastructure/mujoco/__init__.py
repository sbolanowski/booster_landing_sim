"""MuJoCo 6-DoF Falcon booster physics and procedural MJCF builder adapters."""

from __future__ import annotations

from sim_core.infrastructure.mujoco.physics_engine import MuJoCoPhysicsEngine
from sim_core.infrastructure.mujoco.world_builder import build_booster_mjcf_xml

__all__ = ["MuJoCoPhysicsEngine", "build_booster_mjcf_xml"]
