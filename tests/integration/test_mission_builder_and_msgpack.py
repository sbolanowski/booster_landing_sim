"""Integration tests for binary MessagePack telemetry streaming and Mission Builder simulator."""

from __future__ import annotations

from pathlib import Path

import msgpack
from fastapi.testclient import TestClient

from api.main import create_api_app
from sim_core.application.mission_builder import (
    MissionScenarioSpec,
    run_headless_mission_scenario,
)
from sim_core.config import load_app_config
from sim_core.infrastructure.mujoco import MuJoCoPhysicsEngine
from sim_core.infrastructure.storage import ParquetEpisodeStore


def test_msgpack_telemetry_websocket_and_stream_stats(tmp_path: Path) -> None:
    """Gateway streams compact binary MessagePack frames when `?format=msgpack` is requested."""
    app = create_api_app(
        artifacts_dir=tmp_path,
        sim_mode="live",
        enable_upstream_relay=False,
    )
    sample_frame: dict[str, object] = {
        "run_id": "msgpack_smoke",
        "seq": 7,
        "sim_time_s": 1.25,
        "pose": {"x": 12.0, "y": -3.0, "z": 50.0, "agl_m": 25.4},
    }

    with TestClient(app) as client:
        app.state.telemetry_hub.publish_local(sample_frame)
        with client.websocket_connect("/ws/telemetry?format=msgpack") as ws:
            raw_bytes = ws.receive_bytes()
            decoded = msgpack.unpackb(raw_bytes, raw=False)
            assert decoded["run_id"] == "msgpack_smoke"
            assert decoded["seq"] == 7

        stats_resp = client.get("/api/v1/system/stream-stats")
        assert stats_resp.status_code == 200
        body = stats_resp.json()
        assert body["telemetry"]["last_msgpack_bytes"] > 0
        assert body["telemetry"]["last_msgpack_bytes"] < body["telemetry"]["last_json_bytes"]


def test_headless_mission_builder_simulates_and_persists_replayable_episode(
    tmp_path: Path,
) -> None:
    """Headless Mission Builder executes MuJoCo 6-DoF approach and saves valid Parquet episode."""
    config = load_app_config()
    spec = MissionScenarioSpec(
        name="Wind Shear Approach Test",
        target_pad="LZ-1",
        altitude_m=220.0,
        offset_east_m=35.0,
        offset_north_m=-10.0,
        vx_mps=-6.0,
        vy_mps=1.0,
        vz_mps=-18.0,
        pitch_deg=4.0,
        propellant_pct=80.0,
        engine_config=1,
        wind_east_mps=7.0,
        wind_north_mps=-2.0,
        turbulence_intensity=0.4,
        sea_state=2.0,
        legs_deployed=True,
        seed=12,
    )
    summary = run_headless_mission_scenario(
        config=config,
        physics=MuJoCoPhysicsEngine(config=config, artifacts_dir=tmp_path),
        store=ParquetEpisodeStore(artifacts_dir=tmp_path),
        spec=spec,
        max_sim_duration_s=35.0,
    )
    assert summary.sample_count > 10
    assert summary.duration_s > 2.0
    ep_dir = tmp_path / "episodes" / summary.metadata.run_id
    assert (ep_dir / "telemetry.parquet").exists()
    assert (ep_dir / "events.jsonl").exists()
    assert (ep_dir / "summary.json").exists()
