"""Internal FastAPI runtime server hosting MuJoCo SimulationRuntime inside sim_core."""

from __future__ import annotations

import asyncio
from concurrent.futures import ProcessPoolExecutor
import math
import multiprocessing
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

import msgpack
from fastapi import FastAPI, Query, WebSocket, WebSocketDisconnect
from pydantic import BaseModel

from sim_core.application import SimulationRuntime
from sim_core.application.mission_builder import (
    MissionScenarioSpec,
    run_headless_mission_scenario,
)
from sim_core.config import AppConfig, load_app_config
from sim_core.config.constants import DEFAULT_ARTIFACTS_DIR_ENV
from sim_core.domain import BoosterCommand
from sim_core.infrastructure.mujoco import MuJoCoPhysicsEngine
from sim_core.infrastructure.mujoco.environment_models import (
    ASDS_OCISLY_CENTER_X_M,
    ASDS_OCISLY_CENTER_Y_M,
)
from sim_core.infrastructure.native_physics import (
    cpp_worker_threads,
    is_cpp_physics_available,
)
from sim_core.infrastructure.storage import ParquetEpisodeStore
from sim_core.infrastructure.vision import OpenCvPadDetector
from sim_core.interfaces.serialization import (
    serialize_camera_bundle,
    serialize_camera_bundle_binary,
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


class InternalPropulsionConfigRequest(BaseModel):
    """Configure live Merlin engine count (1/3/9) and optional Engine-Out fault index."""

    engine_config: int = 1
    engine_out_index: int | None = None


class InternalEnvironmentConfigRequest(BaseModel):
    """Configure 3D wind shear, Dryden turbulence, Atlantic sea state, and target pad."""

    wind_east_mps: float = 4.5
    wind_north_mps: float = -2.0
    wind_shear_scale: float = 1.0
    turbulence_intensity: float = 0.35
    sea_state: float = 2.4
    target_pad: str = "LZ-1"


class InternalMissionScenarioRequest(BaseModel):
    """Custom Mission Builder payload for live launch or headless replay generation."""

    name: str = "custom_mission"
    target_pad: str = "LZ-1"
    altitude_m: float = 1500.0
    offset_east_m: float = 450.0
    offset_north_m: float = 0.0
    vx_mps: float = -35.0
    vy_mps: float = 0.0
    vz_mps: float = -55.0
    pitch_deg: float = 10.0
    propellant_pct: float = 75.0
    engine_config: int = 1
    engine_out_index: int | None = None
    wind_east_mps: float = 6.0
    wind_north_mps: float = -2.5
    wind_shear_scale: float = 1.0
    turbulence_intensity: float = 0.35
    sea_state: float = 2.4
    legs_deployed: bool = False
    grid_fins_deployed: bool = True
    seed: int = 42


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


_WORKER_CACHE: dict[str, tuple[AppConfig, MuJoCoPhysicsEngine, ParquetEpisodeStore]] = {}


def _run_headless_mission_worker(
    artifacts_dir_str: str, spec: MissionScenarioSpec
) -> dict[str, object]:
    """Execute a headless 6-DoF Mission Builder run inside an isolated worker process.

    Caches the compiled `MuJoCoPhysicsEngine` per worker so subsequent simulations skip
    MJCF compilation and avoid competing for the GIL with the live 200 Hz runtime.
    """
    cached = _WORKER_CACHE.get(artifacts_dir_str)
    if cached is None:
        cfg = load_app_config()
        art_dir = Path(artifacts_dir_str)
        phys = MuJoCoPhysicsEngine(config=cfg, artifacts_dir=art_dir)
        store = ParquetEpisodeStore(artifacts_dir=art_dir, async_flush=False)
        cached = (cfg, phys, store)
        _WORKER_CACHE[artifacts_dir_str] = cached
    cfg, phys, store = cached
    summary = run_headless_mission_scenario(
        config=cfg,
        physics=phys,
        store=store,
        spec=spec,
    )
    return serialize_episode_summary(summary)


def create_sim_core_app() -> FastAPI:
    """Build the internal `sim_core` FastAPI application with managed runtime lifecycle."""
    config = load_app_config()
    artifacts_dir = _resolve_artifacts_dir()
    runtime_holder: dict[str, SimulationRuntime] = {}
    pool_holder: dict[str, ProcessPoolExecutor | None] = {"pool": None}

    def _get_headless_pool() -> ProcessPoolExecutor:
        pool = pool_holder["pool"]
        if pool is None:
            pool = ProcessPoolExecutor(
                max_workers=2,
                mp_context=multiprocessing.get_context("spawn"),
            )
            pool_holder["pool"] = pool
        return pool

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        physics = MuJoCoPhysicsEngine(config=config, artifacts_dir=artifacts_dir)
        vision = OpenCvPadDetector(
            fiducials_config=config.sensors.pad_fiducials,
            jpeg_quality=config.simulation.transport.jpeg_quality,
        )
        recorder = ParquetEpisodeStore(artifacts_dir=artifacts_dir, async_flush=True)
        runtime = SimulationRuntime(
            config=config,
            physics=physics,
            vision=vision,
            recorder=recorder,
            lazy_cameras=True,
            idle_sleep=True,
        )
        runtime_holder["runtime"] = runtime
        runtime.start()
        try:
            yield
        finally:
            runtime.stop()
            recorder.close()
            pool = pool_holder["pool"]
            if pool is not None:
                pool.shutdown(wait=False, cancel_futures=True)
                pool_holder["pool"] = None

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
            "physics_idle": runtime.is_physics_idle,
            "cpp_physics_active": is_cpp_physics_available(),
            "cpp_worker_threads": cpp_worker_threads(),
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

    @app.post("/internal/propulsion-config")
    def set_propulsion_config(payload: InternalPropulsionConfigRequest) -> dict[str, object]:
        """Configure live Merlin engine count (1/3/9) and optional Engine-Out fault."""
        result = runtime_holder["runtime"].set_engine_config(
            engine_config=payload.engine_config,
            engine_out_index=payload.engine_out_index,
        )
        return dict(result)

    @app.post("/internal/environment")
    def set_environment(payload: InternalEnvironmentConfigRequest) -> dict[str, object]:
        """Configure 3D wind shear, Dryden turbulence, sea state, and target pad."""
        return runtime_holder["runtime"].set_environment(
            wind_east_mps=payload.wind_east_mps,
            wind_north_mps=payload.wind_north_mps,
            wind_shear_scale=payload.wind_shear_scale,
            turbulence_intensity=payload.turbulence_intensity,
            sea_state=payload.sea_state,
            target_pad=payload.target_pad,
        )

    @app.post("/internal/scenarios/launch")
    def launch_mission_live(payload: InternalMissionScenarioRequest) -> dict[str, object]:
        """Configure live environment/engines and spawn booster at custom Mission Builder state."""
        runtime = runtime_holder["runtime"]
        target_pad = "ASDS-01" if payload.target_pad.upper() == "ASDS-01" else "LZ-1"
        pad_x = ASDS_OCISLY_CENTER_X_M if target_pad == "ASDS-01" else 0.0
        pad_y = ASDS_OCISLY_CENTER_Y_M if target_pad == "ASDS-01" else 0.0

        runtime.set_environment(
            wind_east_mps=payload.wind_east_mps,
            wind_north_mps=payload.wind_north_mps,
            wind_shear_scale=payload.wind_shear_scale,
            turbulence_intensity=payload.turbulence_intensity,
            sea_state=payload.sea_state,
            target_pad=target_pad,
        )
        runtime.set_engine_config(payload.engine_config, payload.engine_out_index)
        runtime.set_grid_fins_deployed(payload.grid_fins_deployed)

        max_prop = config.booster.mass.max_reentry_propellant_kg
        prop_kg = max(600.0, max_prop * (max(5.0, min(100.0, payload.propellant_pct)) / 100.0))
        base_z = config.booster.spawn.testbench_com_z_m

        run_id = runtime.request_airborne_spawn(
            position_xyz=(
                pad_x + payload.offset_east_m,
                pad_y + payload.offset_north_m,
                base_z + max(0.0, payload.altitude_m),
            ),
            velocity_xyz=(payload.vx_mps, payload.vy_mps, payload.vz_mps),
            pitch_rad=math.radians(payload.pitch_deg),
            legs_deployed=payload.legs_deployed,
            armed=True,
            propellant_kg=prop_kg,
        )
        return {"launched": True, "run_id": run_id, "target_pad": target_pad}

    @app.post("/internal/scenarios/simulate")
    async def simulate_mission_replay(
        payload: InternalMissionScenarioRequest,
    ) -> dict[str, object]:
        """Run a headless 6-DoF MuJoCo Mission Builder flight and persist a replayable episode."""
        spec = MissionScenarioSpec(
            name=payload.name,
            target_pad=payload.target_pad,
            altitude_m=payload.altitude_m,
            offset_east_m=payload.offset_east_m,
            offset_north_m=payload.offset_north_m,
            vx_mps=payload.vx_mps,
            vy_mps=payload.vy_mps,
            vz_mps=payload.vz_mps,
            pitch_deg=payload.pitch_deg,
            propellant_pct=payload.propellant_pct,
            engine_config=payload.engine_config,
            engine_out_index=payload.engine_out_index,
            wind_east_mps=payload.wind_east_mps,
            wind_north_mps=payload.wind_north_mps,
            wind_shear_scale=payload.wind_shear_scale,
            turbulence_intensity=payload.turbulence_intensity,
            sea_state=payload.sea_state,
            legs_deployed=payload.legs_deployed,
            grid_fins_deployed=payload.grid_fins_deployed,
            seed=payload.seed,
        )
        loop = asyncio.get_running_loop()
        summary_dict = await loop.run_in_executor(
            _get_headless_pool(),
            _run_headless_mission_worker,
            str(artifacts_dir),
            spec,
        )
        return {"simulated": True, "summary": summary_dict}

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

    telemetry_cache: dict[str, object] = {
        "seq": -1,
        "msgpack": b"",
        "json": {},
    }
    camera_cache: dict[str, object] = {
        "seq": -1,
        "msgpack": b"",
        "json": None,
    }

    @app.websocket("/internal/ws/telemetry")
    async def ws_telemetry(
        websocket: WebSocket,
        format: str = Query(default="msgpack"),
    ) -> None:
        """Stream latest booster telemetry snapshots event-driven (MessagePack or JSON)."""
        await websocket.accept()
        runtime = runtime_holder["runtime"]
        use_binary = format.lower() == "msgpack"
        runtime.acquire_telemetry_consumer()
        last_seq = -1
        try:
            while True:
                snap = await asyncio.to_thread(runtime.wait_for_telemetry, last_seq, 0.25)
                if snap.seq == last_seq:
                    continue
                last_seq = snap.seq
                if telemetry_cache["seq"] != snap.seq:
                    payload = serialize_telemetry(snap)
                    telemetry_cache["seq"] = snap.seq
                    telemetry_cache["json"] = payload
                    telemetry_cache["msgpack"] = msgpack.packb(payload, use_bin_type=True)
                if use_binary:
                    raw_bin = telemetry_cache["msgpack"]
                    assert isinstance(raw_bin, bytes)
                    await websocket.send_bytes(raw_bin)
                else:
                    await websocket.send_json(telemetry_cache["json"])
        except WebSocketDisconnect:
            return
        finally:
            runtime.release_telemetry_consumer()

    @app.websocket("/internal/ws/cameras")
    async def ws_cameras(
        websocket: WebSocket,
        format: str = Query(default="json"),
    ) -> None:
        """Stream latest dual-camera (`interstage` + `belly`) JPEG bundles on demand."""
        await websocket.accept()
        runtime = runtime_holder["runtime"]
        use_binary = format.lower() == "msgpack"
        runtime.acquire_camera_consumer()
        last_seq = -1
        try:
            while True:
                bundle = await asyncio.to_thread(runtime.wait_for_cameras, last_seq, 0.5)
                if bundle.seq == last_seq:
                    continue
                last_seq = bundle.seq
                if camera_cache["seq"] != bundle.seq:
                    camera_cache["seq"] = bundle.seq
                    camera_cache["msgpack"] = b""
                    camera_cache["json"] = None
                if use_binary:
                    if not camera_cache["msgpack"]:
                        bin_dict = serialize_camera_bundle_binary(bundle)
                        camera_cache["msgpack"] = msgpack.packb(bin_dict, use_bin_type=True)
                    raw_bin = camera_cache["msgpack"]
                    assert isinstance(raw_bin, bytes)
                    await websocket.send_bytes(raw_bin)
                else:
                    if camera_cache["json"] is None:
                        camera_cache["json"] = serialize_camera_bundle(bundle)
                    await websocket.send_json(camera_cache["json"])
        except WebSocketDisconnect:
            return
        finally:
            runtime.release_camera_consumer()

    @app.websocket("/internal/ws/command")
    async def ws_command(websocket: WebSocket) -> None:
        """Receive low-latency booster commands directly over WebSocket."""
        await websocket.accept()
        runtime = runtime_holder["runtime"]
        runtime.acquire_telemetry_consumer()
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
        finally:
            runtime.release_telemetry_consumer()

    return app


app = create_sim_core_app()
