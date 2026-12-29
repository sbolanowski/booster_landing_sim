"""Internal FastAPI runtime server hosting MuJoCo SimulationRuntime inside sim_core."""

from __future__ import annotations

import asyncio
import math
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from sim_core.application import SimulationRuntime
from sim_core.config import load_app_config
from sim_core.config.constants import DEFAULT_ARTIFACTS_DIR_ENV
from sim_core.domain import BoosterCommand
from sim_core.infrastructure.mujoco import MuJoCoPhysicsEngine
from sim_core.infrastructure.storage import ParquetEpisodeStore
from sim_core.infrastructure.vision import OpenCvPadDetector
from sim_core.interfaces.serialization import (
    serialize_camera_bundle,
    serialize_episode_summary,
    serialize_telemetry,
)


class InternalCommandRequest(BaseModel):
    """Booster throttle, divert, and yaw-rate command payload received from the API gateway."""

    vx_mps: float = 0.0
    vy_mps: float = 0.0
    vz_mps: float = 0.0
    yaw_rate_radps: float = 0.0
    throttle_cmd: float = 0.0


class InternalResetRequest(BaseModel):
    """Simulation reset parameters received from the API gateway."""

    seed: int | None = None
    record_episode: bool = False


class InternalRecordingRequest(BaseModel):
    """Toggle payload to start or stop Flight Data Recorder persistence."""

    enabled: bool


class InternalArmRequest(BaseModel):
    """Request payload to arm or disarm Merlin propulsion & TVC hydraulics."""

    armed: bool


class InternalLegsRequest(BaseModel):
    """Request payload to deploy (True) or stow (False) the 4 landing legs."""

    deployed: bool


class InternalGridFinsRequest(BaseModel):
    """Request payload to unfold (True) or stow flat (False) the 4 titanium grid fins."""

    deployed: bool


class InternalOverrideRequest(BaseModel):
    """Request payload to enable (True) or disable (False) 20-deg attitude limit override."""

    enabled: bool


class InternalSasModeRequest(BaseModel):
    """Request payload to select a KSP-style SAS attitude hold vector mode."""

    mode: str = "STABILITY"


class InternalSpawnRequest(BaseModel):
    """Request payload to spawn the live booster into an airborne approach state."""

    x_m: float = 500.0
    y_m: float = 0.0
    z_m: float = 1024.68
    vx_mps: float = -28.0
    vy_mps: float = 0.0
    vz_mps: float = -40.0
    pitch_deg: float = 8.0
    legs_deployed: bool = False
    armed: bool = True
    propellant_kg: float | None = None


def _resolve_artifacts_dir() -> Path:
    """Resolve the writable artifacts directory from environment or repository root."""
    env_dir = os.environ.get(DEFAULT_ARTIFACTS_DIR_ENV)
    if env_dir:
        return Path(env_dir).resolve()
    return Path(__file__).resolve().parents[3] / "artifacts"


def create_sim_core_app() -> FastAPI:
    """Build the internal `sim_core` FastAPI application with managed runtime lifecycle."""
    config = load_app_config()
    artifacts_dir = _resolve_artifacts_dir()
    runtime_holder: dict[str, SimulationRuntime] = {}

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        physics = MuJoCoPhysicsEngine(config=config, artifacts_dir=artifacts_dir)
        vision = OpenCvPadDetector(
            fiducials_config=config.sensors.pad_fiducials,
            jpeg_quality=config.simulation.transport.jpeg_quality,
        )
        recorder = ParquetEpisodeStore(artifacts_dir=artifacts_dir)
        runtime = SimulationRuntime(
            config=config,
            physics=physics,
            vision=vision,
            recorder=recorder,
        )
        runtime_holder["runtime"] = runtime
        runtime.start()
        try:
            yield
        finally:
            runtime.stop()

    app = FastAPI(title="booster_landing_sim Core Runtime", version="0.1.0", lifespan=lifespan)

    @app.get("/health")
    def health() -> dict[str, object]:
        """Return sim_core runtime liveness and current simulation clock."""
        runtime = runtime_holder["runtime"]
        snap = runtime.get_latest_telemetry()
        return {
            "status": "ok",
            "service": "sim_core",
            "run_id": snap.run_id,
            "sim_time_s": round(snap.sim_time_s, 3),
            "mode": snap.mode.value,
            "reentry_phase": snap.reentry_phase.value,
        }

    @app.get("/internal/state")
    def get_state() -> dict[str, object]:
        """Return the latest telemetry snapshot from the lock-free mailbox."""
        return serialize_telemetry(runtime_holder["runtime"].get_latest_telemetry())

    @app.get("/internal/cameras")
    def get_cameras() -> dict[str, object]:
        """Return the latest dual-camera (`interstage` + `belly`) JPEG bundle."""
        return serialize_camera_bundle(runtime_holder["runtime"].get_latest_cameras())

    @app.post("/internal/command")
    def set_command(payload: InternalCommandRequest) -> dict[str, object]:
        """Apply a booster velocity/yaw-rate guidance or testbench setpoint."""
        runtime_holder["runtime"].set_command(
            BoosterCommand(
                vx_mps=payload.vx_mps,
                vy_mps=payload.vy_mps,
                vz_mps=payload.vz_mps,
                yaw_rate_radps=payload.yaw_rate_radps,
                throttle_cmd=max(0.0, min(1.0, payload.throttle_cmd)),
            )
        )
        return {"accepted": True}

    @app.post("/internal/fts")
    def trigger_fts() -> dict[str, object]:
        """Immediately latch Flight Termination System (FTS)."""
        runtime_holder["runtime"].trigger_fts()
        return {"fts_active": True, "propulsion_armed": False}

    @app.post("/internal/arm")
    def set_propulsion_armed(payload: InternalArmRequest) -> dict[str, object]:
        """Arm or disarm Merlin propulsion & TVC hydraulics."""
        resulting = runtime_holder["runtime"].set_propulsion_armed(payload.armed)
        return {"propulsion_armed": resulting}

    @app.post("/internal/legs")
    def set_legs_deployed(payload: InternalLegsRequest) -> dict[str, object]:
        """Command the 4 shock-absorbing landing legs to deploy or stow."""
        state = runtime_holder["runtime"].set_legs_deployed(payload.deployed)
        return {"deployed_requested": payload.deployed, "legs_state": state.value}

    @app.post("/internal/grid-fins")
    def set_grid_fins_deployed(payload: InternalGridFinsRequest) -> dict[str, object]:
        """Command the 4 titanium grid fins to deploy (90 deg) or stow flat."""
        state = runtime_holder["runtime"].set_grid_fins_deployed(payload.deployed)
        return {"deployed_requested": payload.deployed, "grid_fins_state": state.value}

    @app.post("/internal/override")
    def set_attitude_override(payload: InternalOverrideRequest) -> dict[str, object]:
        """Enable unlimited 360-deg flight control override or restore 20-deg SAS tilt limit."""
        resulting = runtime_holder["runtime"].set_attitude_override(payload.enabled)
        return {"attitude_override": resulting}

    @app.post("/internal/sas-mode")
    def set_sas_mode(payload: InternalSasModeRequest) -> dict[str, object]:
        """Select KSP-style SAS attitude hold target mode (PROGRADE, RETROGRADE, NORMAL, etc.)."""
        resulting = runtime_holder["runtime"].set_sas_mode(payload.mode)
        return {"sas_mode": resulting}

    @app.post("/internal/reset")
    def reset_simulation(payload: InternalResetRequest) -> dict[str, object]:
        """Schedule a deterministic booster simulation reset."""
        run_id = runtime_holder["runtime"].request_reset(
            seed=payload.seed,
            record_episode=payload.record_episode,
        )
        return {"reset": True, "run_id": run_id}

    @app.post("/internal/spawn")
    def spawn_airborne(payload: InternalSpawnRequest) -> dict[str, object]:
        """Spawn the live booster directly into an airborne approach initial condition."""
        run_id = runtime_holder["runtime"].request_airborne_spawn(
            position_xyz=(payload.x_m, payload.y_m, payload.z_m),
            velocity_xyz=(payload.vx_mps, payload.vy_mps, payload.vz_mps),
            pitch_rad=math.radians(payload.pitch_deg),
            legs_deployed=payload.legs_deployed,
            armed=payload.armed,
            propellant_kg=payload.propellant_kg,
        )
        return {"spawned": True, "run_id": run_id}

    @app.post("/internal/recording")
    def toggle_recording(payload: InternalRecordingRequest) -> dict[str, object]:
        """Start or stop live Flight Data Recorder persistence."""
        runtime = runtime_holder["runtime"]
        runtime.set_recording(payload.enabled)
        summary = runtime.get_last_saved_summary()
        return {
            "requested_recording": payload.enabled,
            "last_saved_summary": (
                serialize_episode_summary(summary) if summary is not None else None
            ),
        }

    @app.websocket("/internal/ws/telemetry")
    async def ws_telemetry(websocket: WebSocket) -> None:
        """Stream latest booster telemetry snapshots at configured cadence."""
        await websocket.accept()
        period_s = 1.0 / config.simulation.timing.telemetry_rate_hz
        runtime = runtime_holder["runtime"]
        try:
            while True:
                payload = serialize_telemetry(runtime.get_latest_telemetry())
                await websocket.send_json(payload)
                await asyncio.sleep(period_s)
        except WebSocketDisconnect:
            return

    @app.websocket("/internal/ws/cameras")
    async def ws_cameras(websocket: WebSocket) -> None:
        """Stream latest dual-camera (`interstage` + `belly`) JPEG bundles."""
        await websocket.accept()
        period_s = 1.0 / config.simulation.timing.camera_rate_hz
        runtime = runtime_holder["runtime"]
        try:
            while True:
                payload = serialize_camera_bundle(runtime.get_latest_cameras())
                await websocket.send_json(payload)
                await asyncio.sleep(period_s)
        except WebSocketDisconnect:
            return

    @app.websocket("/internal/ws/command")
    async def ws_command(websocket: WebSocket) -> None:
        """Receive low-latency booster commands directly over WebSocket."""
        await websocket.accept()
        runtime = runtime_holder["runtime"]
        try:
            while True:
                data = await websocket.receive_json()
                runtime.set_command(
                    BoosterCommand(
                        vx_mps=float(data.get("vx_mps", 0.0)),
                        vy_mps=float(data.get("vy_mps", 0.0)),
                        vz_mps=float(data.get("vz_mps", 0.0)),
                        yaw_rate_radps=float(data.get("yaw_rate_radps", 0.0)),
                        throttle_cmd=max(0.0, min(1.0, float(data.get("throttle_cmd", 0.0)))),
                    )
                )
                client_ts_ms = data.get("client_ts_ms")
                if client_ts_ms is not None:
                    await websocket.send_json({"ack": True, "client_ts_ms": client_ts_ms})
        except WebSocketDisconnect:
            return

    return app


app = create_sim_core_app()
