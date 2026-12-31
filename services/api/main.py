"""Public FastAPI gateway for BoosterLanding-Sim (REST, WebSockets, and Replay API).

Strictly free of MuJoCo and OpenCV imports so the `replay` Docker profile runs
lightweight with zero simulation compute.
"""

from __future__ import annotations

import asyncio
import os
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Final

import httpx
import websockets
from fastapi import FastAPI, HTTPException, Query, WebSocket, WebSocketDisconnect, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse

from api.schemas import (
    ArmRequest,
    AuditEventSchema,
    BoosterCommandRequest,
    EnvironmentConfigRequest,
    EpisodeDetailResponse,
    EpisodeSummarySchema,
    GridFinsRequest,
    HealthResponse,
    LegsRequest,
    MissionScenarioRequest,
    OverrideRequest,
    PropulsionConfigRequest,
    RecordingRequest,
    ResetRequest,
    SasModeRequest,
    SpawnRequest,
)
from api.stream_hub import StreamHub
from sim_core.application.replay_service import ReplayService
from sim_core.config import AppConfig, load_app_config
from sim_core.config.constants import (
    DEFAULT_ARTIFACTS_DIR_ENV,
    DEFAULT_SIM_CORE_URL_ENV,
    DEFAULT_SIM_MODE_ENV,
    SIM_MODE_LIVE,
    SIM_MODE_REPLAY,
)
from sim_core.domain.exceptions import EpisodeNotFoundError
from sim_core.infrastructure.storage.parquet_store import ParquetEpisodeStore
from sim_core.interfaces.serialization import (
    serialize_audit_event,
    serialize_episode_summary,
    serialize_public_config,
)

_DEFAULT_SIM_CORE_URL: Final[str] = "http://sim_core:8001"
_UPSTREAM_TIMEOUT_S: Final[float] = 4.0


def _http_to_ws_url(http_url: str, ws_path: str) -> str:
    """Convert an `http(s)://` base URL into a matching `ws(s)://` endpoint URL."""
    stripped = http_url.rstrip("/")
    if stripped.startswith("https://"):
        base_ws = "wss://" + stripped[len("https://") :]
    elif stripped.startswith("http://"):
        base_ws = "ws://" + stripped[len("http://") :]
    else:
        base_ws = stripped
    return f"{base_ws}{ws_path}"


def _resolve_artifacts_dir() -> Path:
    """Resolve the artifacts root directory from environment or repository default."""
    env_dir = os.environ.get(DEFAULT_ARTIFACTS_DIR_ENV)
    if env_dir:
        return Path(env_dir).resolve()
    return Path(__file__).resolve().parents[2] / "artifacts"


def create_api_app(
    config: AppConfig | None = None,
    artifacts_dir: Path | None = None,
    sim_mode: str | None = None,
    sim_core_url: str | None = None,
    enable_upstream_relay: bool = True,
) -> FastAPI:
    """Construct the public BoosterLanding-Sim FastAPI gateway application."""
    resolved_config = config if config is not None else load_app_config()
    resolved_artifacts = (
        artifacts_dir if artifacts_dir is not None else _resolve_artifacts_dir()
    )
    resolved_mode = (
        sim_mode
        if sim_mode is not None
        else os.environ.get(DEFAULT_SIM_MODE_ENV, SIM_MODE_LIVE).lower()
    )
    resolved_sim_url = (
        sim_core_url
        if sim_core_url is not None
        else os.environ.get(DEFAULT_SIM_CORE_URL_ENV, _DEFAULT_SIM_CORE_URL)
    )

    store = ParquetEpisodeStore(artifacts_dir=resolved_artifacts)
    replay_service = ReplayService(
        reader=store,
        max_points_limit=resolved_config.simulation.transport.max_replay_points_per_request,
    )

    queue_size = resolved_config.simulation.transport.ws_client_queue_size
    telemetry_hub = StreamHub(
        upstream_ws_url=_http_to_ws_url(resolved_sim_url, "/internal/ws/telemetry?format=msgpack"),
        queue_size=queue_size,
        on_demand=True,
    )
    camera_hub = StreamHub(
        upstream_ws_url=_http_to_ws_url(resolved_sim_url, "/internal/ws/cameras?format=msgpack"),
        queue_size=queue_size,
        on_demand=True,
    )

    http_client_holder: dict[str, httpx.AsyncClient] = {}

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        http_client_holder["client"] = httpx.AsyncClient(
            base_url=resolved_sim_url,
            timeout=_UPSTREAM_TIMEOUT_S,
        )
        if resolved_mode == SIM_MODE_LIVE and enable_upstream_relay:
            telemetry_hub.start()
            camera_hub.start()
        try:
            yield
        finally:
            await telemetry_hub.stop()
            await camera_hub.stop()
            await http_client_holder["client"].aclose()

    app = FastAPI(
        title="booster_landing_sim Public API Gateway",
        version="0.1.0",
        lifespan=lifespan,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
        max_age=3600,
    )
    app.add_middleware(GZipMiddleware, minimum_size=1024)

    app.state.telemetry_hub = telemetry_hub
    app.state.camera_hub = camera_hub

    async def _proxy_post(
        path: str,
        json_body: dict[str, object] | None = None,
        timeout_s: float = _UPSTREAM_TIMEOUT_S,
    ) -> dict[str, object]:
        """Forward a control POST request to `sim_core` when running in live mode."""
        if resolved_mode != SIM_MODE_LIVE:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=f"Live simulation controls are disabled in '{SIM_MODE_REPLAY}' mode.",
            )
        client = http_client_holder["client"]
        try:
            response = await client.post(path, json=json_body, timeout=timeout_s)
            response.raise_for_status()
            data: dict[str, object] = response.json()
            return data
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Failed to reach sim_core upstream at {resolved_sim_url}: {exc}",
            ) from exc

    @app.get("/health", response_model=HealthResponse)
    async def health() -> HealthResponse:
        """Report gateway health, operating mode, and upstream `sim_core` connectivity."""
        reachable = False
        if resolved_mode == SIM_MODE_LIVE:
            try:
                resp = await http_client_holder["client"].get("/health")
                reachable = resp.status_code == status.HTTP_200_OK
            except httpx.HTTPError:
                reachable = False

        return HealthResponse(
            status="ok",
            service="api",
            sim_mode=resolved_mode,
            sim_core_reachable=reachable,
            mission_name=resolved_config.mission.name,
            config_hash=resolved_config.config_hash,
        )

    @app.get("/api/v1/config")
    def get_public_config() -> dict[str, object]:
        """Return public Falcon booster geometry, LZ-1 pad specs, and range-safety limits."""
        payload = serialize_public_config(resolved_config)
        payload["sim_mode"] = resolved_mode
        return payload

    @app.get("/api/v1/maps/{layer}")
    def get_cape_canaveral_map(layer: str) -> FileResponse:
        """Serve georeferenced KSC, Florida, North America & 8K spherical Earth textures."""
        allowed_layers = (
            "local",
            "mid",
            "regional",
            "peninsula",
            "continental",
            "globe",
            "globe_bump",
            "lc39a",
        )
        if layer not in allowed_layers:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Unsupported map layer '{layer}'. Allowed: {', '.join(allowed_layers)}.",
            )
        gen_dir = resolved_artifacts / "generated"
        jpg_path = gen_dir / f"cape_canaveral_{layer}.jpg"
        png_path = gen_dir / f"cape_canaveral_{layer}.png"
        if jpg_path.exists():
            map_path = jpg_path
            media_type = "image/jpeg"
        elif png_path.exists():
            map_path = png_path
            media_type = "image/png"
        else:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Cape Canaveral '{layer}' map texture not yet generated.",
            )
        stat = map_path.stat()
        etag = f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'
        return FileResponse(
            path=map_path,
            media_type=media_type,
            headers={
                "Cache-Control": "public, max-age=86400",
                "ETag": etag,
            },
        )

    @app.get("/api/v1/simulation/state")
    async def get_live_state() -> dict[str, object]:
        """Fetch a single on-demand booster telemetry snapshot from `sim_core`."""
        if resolved_mode != SIM_MODE_LIVE:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Live simulation state unavailable in replay mode.",
            )
        try:
            resp = await http_client_holder["client"].get("/internal/state")
            resp.raise_for_status()
            data: dict[str, object] = resp.json()
            return data
        except httpx.HTTPError as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Unable to fetch state from sim_core: {exc}",
            ) from exc

    @app.post("/api/v1/simulation/command")
    async def send_command(request: BoosterCommandRequest) -> dict[str, object]:
        """Send a booster velocity/yaw-rate guidance or testbench setpoint."""
        return await _proxy_post("/internal/command", request.model_dump())

    @app.post("/api/v1/simulation/fts")
    async def trigger_fts() -> dict[str, object]:
        """Immediately engage Flight Termination System (FTS / Emergency Engine Cutoff)."""
        return await _proxy_post("/internal/fts")

    @app.post("/api/v1/simulation/arm")
    async def arm_propulsion(request: ArmRequest) -> dict[str, object]:
        """Arm or disarm Merlin engine propulsion and TVC hydraulics."""
        return await _proxy_post("/internal/arm", request.model_dump())

    @app.post("/api/v1/simulation/legs")
    async def set_legs(request: LegsRequest) -> dict[str, object]:
        """Command the 4 shock-absorbing landing legs to deploy or stow."""
        return await _proxy_post("/internal/legs", request.model_dump())

    @app.post("/api/v1/simulation/grid-fins")
    async def set_grid_fins(request: GridFinsRequest) -> dict[str, object]:
        """Command the 4 titanium aerodynamic grid fins to deploy or stow flat."""
        return await _proxy_post("/internal/grid-fins", request.model_dump())

    @app.post("/api/v1/simulation/override")
    async def set_override(request: OverrideRequest) -> dict[str, object]:
        """Enable or disable flight-control attitude override (bypasses 20-deg tilt limit)."""
        return await _proxy_post("/internal/override", request.model_dump())

    @app.post("/api/v1/simulation/sas-mode")
    async def set_sas_mode(request: SasModeRequest) -> dict[str, object]:
        """Select KSP-style NavBall SAS attitude hold vector (PROGRADE, RETROGRADE, NORMAL...)."""
        return await _proxy_post("/internal/sas-mode", request.model_dump())

    @app.post("/api/v1/simulation/reset")
    async def reset_simulation(request: ResetRequest) -> dict[str, object]:
        """Reset the live booster episode deterministically, clearing FTS."""
        return await _proxy_post("/internal/reset", request.model_dump())

    @app.post("/api/v1/simulation/spawn")
    async def spawn_airborne(request: SpawnRequest) -> dict[str, object]:
        """Spawn the live booster into an airborne approach initial state (e.g. 1 km / 500 m)."""
        return await _proxy_post("/internal/spawn", request.model_dump())

    @app.get("/api/v1/system/stream-stats")
    def get_stream_stats() -> dict[str, object]:
        """Report binary MessagePack vs JSON streaming efficiency & connected clients."""
        return {
            "telemetry": telemetry_hub.stats(),
            "cameras": camera_hub.stats(),
        }

    @app.post("/api/v1/simulation/propulsion-config")
    async def set_propulsion_config(request: PropulsionConfigRequest) -> dict[str, object]:
        """Configure live Merlin engine cluster (1 / 3 / 9) and optional Engine-Out fault."""
        return await _proxy_post("/internal/propulsion-config", request.model_dump())

    @app.post("/api/v1/simulation/environment")
    async def set_environment(request: EnvironmentConfigRequest) -> dict[str, object]:
        """Configure 3D wind shear, Dryden turbulence, Atlantic sea state, and target pad."""
        return await _proxy_post("/internal/environment", request.model_dump())

    @app.post("/api/v1/scenarios/launch")
    async def launch_mission_scenario(request: MissionScenarioRequest) -> dict[str, object]:
        """Launch a custom Mission Builder scenario immediately in live MuJoCo simulation."""
        return await _proxy_post("/internal/scenarios/launch", request.model_dump(), timeout_s=10.0)

    @app.post("/api/v1/scenarios/simulate")
    async def simulate_mission_scenario(request: MissionScenarioRequest) -> dict[str, object]:
        """Run a headless 6-DoF MuJoCo Mission Builder flight and persist it for Replay."""
        return await _proxy_post(
            "/internal/scenarios/simulate", request.model_dump(), timeout_s=90.0
        )

    @app.post("/api/v1/simulation/recording")
    async def toggle_recording(request: RecordingRequest) -> dict[str, object]:
        """Start or stop Flight Data Recorder persistence to disk."""
        return await _proxy_post("/internal/recording", request.model_dump())

    @app.get("/api/v1/replays", response_model=list[EpisodeSummarySchema])
    def list_replays() -> list[EpisodeSummarySchema]:
        """List all recorded booster flight summaries available in `artifacts/episodes/`."""
        summaries = replay_service.list_episodes()
        return [
            EpisodeSummarySchema.model_validate(serialize_episode_summary(item))
            for item in summaries
        ]

    @app.get("/api/v1/replays/{run_id}", response_model=EpisodeDetailResponse)
    def get_replay(
        run_id: str,
        max_points: int | None = Query(default=None, ge=1),
    ) -> EpisodeDetailResponse:
        """Load full metadata, telemetry time series, and flight events for a replay."""
        try:
            summary, rows, events = replay_service.load_episode(
                run_id=run_id, max_points=max_points
            )
        except EpisodeNotFoundError as exc:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

        return EpisodeDetailResponse(
            summary=EpisodeSummarySchema.model_validate(serialize_episode_summary(summary)),
            telemetry=rows,
            events=[
                AuditEventSchema.model_validate(serialize_audit_event(ev)) for ev in events
            ],
        )

    @app.websocket("/ws/telemetry")
    async def ws_telemetry(
        websocket: WebSocket,
        format: str = Query(default="json"),
    ) -> None:
        """Stream live booster telemetry in compact MessagePack binary (`?format=msgpack`) or JSON."""
        await websocket.accept()
        if format.lower() == "msgpack":
            bqueue = telemetry_hub.subscribe_binary()
            try:
                while True:
                    raw_bin = await bqueue.get()
                    await websocket.send_bytes(raw_bin)
            except WebSocketDisconnect:
                return
            finally:
                telemetry_hub.unsubscribe_binary(bqueue)
        else:
            queue = telemetry_hub.subscribe()
            try:
                while True:
                    raw_payload = await queue.get()
                    await websocket.send_text(raw_payload)
            except WebSocketDisconnect:
                return
            finally:
                telemetry_hub.unsubscribe(queue)

    @app.websocket("/ws/cameras")
    async def ws_cameras(
        websocket: WebSocket,
        format: str = Query(default="json"),
    ) -> None:
        """Stream live dual-camera (`interstage` + `belly`) bundles in MessagePack or JSON."""
        await websocket.accept()
        if format.lower() == "msgpack":
            bqueue = camera_hub.subscribe_binary()
            try:
                while True:
                    raw_bin = await bqueue.get()
                    await websocket.send_bytes(raw_bin)
            except WebSocketDisconnect:
                return
            finally:
                camera_hub.unsubscribe_binary(bqueue)
        else:
            queue = camera_hub.subscribe()
            try:
                while True:
                    raw_payload = await queue.get()
                    await websocket.send_text(raw_payload)
            except WebSocketDisconnect:
                return
            finally:
                camera_hub.unsubscribe(queue)

    @app.websocket("/ws/command")
    async def ws_command(websocket: WebSocket) -> None:
        """Low-latency bidirectional command proxy directly to `sim_core` WebSocket."""
        await websocket.accept()
        if resolved_mode != SIM_MODE_LIVE:
            await websocket.close(code=1008, reason="Live commands unavailable in replay mode")
            return

        upstream_url = _http_to_ws_url(resolved_sim_url, "/internal/ws/command")
        try:
            async with websockets.connect(upstream_url, ping_interval=15.0) as upstream:

                async def _client_to_upstream() -> None:
                    while True:
                        msg = await websocket.receive_text()
                        await upstream.send(msg)

                async def _upstream_to_client() -> None:
                    async for ack in upstream:
                        if isinstance(ack, bytes):
                            await websocket.send_text(ack.decode("utf-8"))
                        else:
                            await websocket.send_text(ack)

                c2u = asyncio.create_task(_client_to_upstream())
                u2c = asyncio.create_task(_upstream_to_client())
                done, pending = await asyncio.wait(
                    {c2u, u2c}, return_when=asyncio.FIRST_COMPLETED
                )
                for task in pending:
                    task.cancel()
                for task in done:
                    _ = task.exception()
        except (WebSocketDisconnect, Exception):
            return

    return app


app = create_api_app()
