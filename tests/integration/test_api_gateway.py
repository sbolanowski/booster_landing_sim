"""Integration & contract tests for the lightweight public FastAPI gateway."""

from __future__ import annotations

import ast
from pathlib import Path

from fastapi.testclient import TestClient

from api.main import create_api_app
from sim_core.config import load_app_config
from sim_core.domain import (
    AeroThermalTelemetry,
    AuditEvent,
    AvionicsBusSample,
    BoosterCommand,
    BoosterState,
    ControlSurfacesTelemetry,
    EpisodeMetadata,
    EulerAngles,
    EventType,
    FlightMode,
    ImuSample,
    LegDeploymentState,
    Pose3D,
    PropulsionTelemetry,
    RadarAltimeterSample,
    RangeSafetyStatus,
    ReentryPhase,
    TelemetrySnapshot,
    Twist3D,
    Vector3,
)
from sim_core.infrastructure.storage import ParquetEpisodeStore

FORBIDDEN_API_IMPORTS = frozenset({"mujoco", "cv2", "PIL"})


def _seed_sample_episode(artifacts_dir: Path, run_id: str) -> None:
    """Persist a deterministic recorded booster episode fixture into `artifacts_dir`."""
    store = ParquetEpisodeStore(artifacts_dir=artifacts_dir)
    store.start_episode(
        EpisodeMetadata(
            run_id=run_id,
            schema_version="1.0.0",
            mission_name="phase0_testbench",
            seed=42,
            config_hash="deadbeef",
            created_at_utc="2026-12-28T12:15:00Z",
        )
    )
    store.record_event(
        AuditEvent(
            sim_time_s=0.0,
            wall_time_ms=1700000000000,
            event_type=EventType.EPISODE_STARTED,
            message="Started booster fixture episode.",
        )
    )
    for idx in range(4):
        store.record_sample(
            TelemetrySnapshot(
                run_id=run_id,
                seq=idx + 1,
                sim_time_s=idx * 0.1,
                wall_time_ms=1700000000000 + idx * 100,
                mode=FlightMode.TESTBENCH,
                reentry_phase=ReentryPhase.TESTBENCH,
                recording=True,
                booster=BoosterState(
                    sim_time_s=idx * 0.1,
                    pose=Pose3D(
                        position=Vector3(0.0, 0.0, 25.0 + idx * 2.0),
                        orientation=EulerAngles(0.0, 0.0, 0.0),
                    ),
                    twist=Twist3D(linear=Vector3(0.0, 0.0, 2.0), angular=Vector3(0.0, 0.0, 0.0)),
                    agl_m=0.4 + idx * 2.0,
                ),
                propulsion=PropulsionTelemetry(
                    total_mass_kg=26900.0 - idx * 10.0,
                    propellant_mass_kg=4700.0 - idx * 10.0,
                    propellant_pct=98.0,
                    com_z_from_base_m=18.4,
                    throttle=0.42,
                    thrust_kn=355.0,
                    isp_s=282.0,
                    tvc_pitch_deg=0.0,
                    tvc_yaw_deg=0.0,
                ),
                aerothermal=AeroThermalTelemetry(),
                surfaces=ControlSurfacesTelemetry(legs_state=LegDeploymentState.LOCKED),
                imu=ImuSample(
                    linear_acceleration=Vector3(0.0, 0.0, 11.8),
                    angular_velocity=Vector3(0.0, 0.0, 0.0),
                ),
                radar_altimeter=RadarAltimeterSample(distance_m=4.6 + idx * 2.0, valid=True),
                avionics_bus=AvionicsBusSample(
                    bus_voltage_v=28.0,
                    bus_current_a=14.0,
                    propellant_pct=98.0,
                    low_propellant_warning=False,
                    critical_propellant=False,
                ),
                command_applied=BoosterCommand(vz_mps=2.0),
                safety=RangeSafetyStatus(
                    fts_active=False,
                    corridor_clamped=False,
                    deadman_expired=False,
                    propellant_depleted=False,
                    propulsion_armed=True,
                ),
            )
        )
    store.finalize_episode()


def test_api_replay_mode_endpoints_and_disabled_live_controls(tmp_path: Path) -> None:
    """In replay mode, health/config/replays succeed while live booster controls return 503."""
    _seed_sample_episode(tmp_path, "sample_booster_replay_01")
    app = create_api_app(
        config=load_app_config(),
        artifacts_dir=tmp_path,
        sim_mode="replay",
        enable_upstream_relay=False,
    )

    with TestClient(app) as client:
        health = client.get("/health")
        assert health.status_code == 200
        assert health.json()["sim_mode"] == "replay"

        cfg = client.get("/api/v1/config")
        assert cfg.status_code == 200
        assert cfg.json()["booster"]["total_height_m"] == 41.2
        assert cfg.json()["landing_pad"]["name"] == "LZ-1"
        assert len(cfg.json()["landing_pad"]["all_marker_ids"]) == 8

        replays = client.get("/api/v1/replays")
        assert replays.status_code == 200
        assert len(replays.json()) == 1
        assert replays.json()[0]["run_id"] == "sample_booster_replay_01"

        detail = client.get("/api/v1/replays/sample_booster_replay_01")
        assert detail.status_code == 200
        assert detail.json()["summary"]["sample_count"] == 4
        assert len(detail.json()["telemetry"]) == 4

        missing = client.get("/api/v1/replays/does_not_exist")
        assert missing.status_code == 404

        cmd_resp = client.post("/api/v1/simulation/command", json={"vz_mps": 4.0})
        assert cmd_resp.status_code == 503


def test_api_websocket_telemetry_fanout(tmp_path: Path) -> None:
    """WebSocket subscribers receive broadcasted booster telemetry frames immediately."""
    app = create_api_app(
        config=load_app_config(),
        artifacts_dir=tmp_path,
        sim_mode="live",
        enable_upstream_relay=False,
    )
    sample_frame: dict[str, object] = {
        "run_id": "ws_booster_test_01",
        "seq": 1,
        "sim_time_s": 0.25,
        "mode": "TESTBENCH",
    }

    with TestClient(app) as client:
        app.state.telemetry_hub.publish_local(sample_frame)
        with client.websocket_connect("/ws/telemetry") as ws:
            received = ws.receive_json()
            assert received["run_id"] == "ws_booster_test_01"
            assert received["seq"] == 1


def test_api_service_has_zero_mujoco_or_opencv_imports() -> None:
    """Verify lightweight gateway invariant: services/api never imports MuJoCo or OpenCV."""
    api_dir = Path(__file__).resolve().parents[2] / "services" / "api"
    for py_file in api_dir.glob("*.py"):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    assert alias.name.split(".")[0] not in FORBIDDEN_API_IMPORTS
            elif isinstance(node, ast.ImportFrom) and node.module:
                assert node.module.split(".")[0] not in FORBIDDEN_API_IMPORTS
