"""Unit tests for Flight Data Recorder Parquet + JSONL episode persistence."""

from __future__ import annotations

from pathlib import Path

import pytest

from sim_core.domain import (
    AeroThermalTelemetry,
    AuditEvent,
    AvionicsBusSample,
    BoosterCommand,
    BoosterState,
    ControlSurfacesTelemetry,
    EpisodeMetadata,
    EpisodeNotFoundError,
    EulerAngles,
    EventType,
    FlightMode,
    ImuSample,
    LegDeploymentState,
    PadFiducialDetection,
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


def _make_booster_snapshot(seq: int, sim_time_s: float, altitude_m: float) -> TelemetrySnapshot:
    """Create a deterministic Falcon booster `TelemetrySnapshot` fixture."""
    return TelemetrySnapshot(
        run_id="unit_test_booster_ep",
        seq=seq,
        sim_time_s=sim_time_s,
        wall_time_ms=1700000000000 + seq * 50,
        mode=FlightMode.TESTBENCH,
        reentry_phase=ReentryPhase.TESTBENCH,
        recording=True,
        booster=BoosterState(
            sim_time_s=sim_time_s,
            pose=Pose3D(
                position=Vector3(0.2 * seq, 0.0, altitude_m),
                orientation=EulerAngles(0.0, 0.01, 0.0),
            ),
            twist=Twist3D(linear=Vector3(1.0, 0.0, 2.0), angular=Vector3(0.0, 0.0, 0.0)),
            agl_m=max(0.0, altitude_m - 24.6),
        ),
        propulsion=PropulsionTelemetry(
            total_mass_kg=26800.0 - seq * 5.0,
            propellant_mass_kg=4600.0 - seq * 5.0,
            propellant_pct=95.0,
            com_z_from_base_m=18.3,
            throttle=0.42,
            thrust_kn=355.0,
            isp_s=283.0,
            tvc_pitch_deg=1.1,
            tvc_yaw_deg=-0.4,
        ),
        aerothermal=AeroThermalTelemetry(
            mach=0.12,
            dynamic_pressure_kpa=0.95,
            heat_flux_kwpm2=0.4,
            tps_temp_k=294.0,
            plasma_index=0.0,
            plasma_blackout=False,
        ),
        surfaces=ControlSurfacesTelemetry(
            grid_fins_deg=(2.0, -2.0, 1.0, -1.0),
            legs_state=LegDeploymentState.LOCKED,
            legs_deploy_progress=1.0,
            leg_contacts=(False, False, False, False),
        ),
        imu=ImuSample(
            linear_acceleration=Vector3(0.0, 0.0, 12.5),
            angular_velocity=Vector3(0.0, 0.0, 0.0),
        ),
        radar_altimeter=RadarAltimeterSample(distance_m=max(1.0, altitude_m - 20.4), valid=True),
        avionics_bus=AvionicsBusSample(
            bus_voltage_v=28.2,
            bus_current_a=18.4,
            propellant_pct=95.0,
            low_propellant_warning=False,
            critical_propellant=False,
        ),
        command_applied=BoosterCommand(vx_mps=1.0, vy_mps=0.0, vz_mps=2.0, yaw_rate_radps=0.0),
        safety=RangeSafetyStatus(
            fts_active=False,
            corridor_clamped=False,
            deadman_expired=False,
            propellant_depleted=False,
            propulsion_armed=True,
        ),
        fiducial_detections=(
            PadFiducialDetection(
                marker_id=4,
                tier="MICRO",
                center_px=(240.0, 180.0),
                corners_px=((220.0, 160.0), (260.0, 160.0), (260.0, 200.0), (220.0, 200.0)),
            ),
        ),
    )


def test_parquet_booster_episode_round_trip(tmp_path: Path) -> None:
    """Recorded booster telemetry samples and flight events persist and reload accurately."""
    store = ParquetEpisodeStore(artifacts_dir=tmp_path)
    metadata = EpisodeMetadata(
        run_id="ep_booster_roundtrip_001",
        schema_version="1.0.0",
        mission_name="phase0_testbench",
        seed=42,
        config_hash="abc123",
        created_at_utc="2026-12-28T12:00:00Z",
    )

    store.start_episode(metadata)
    assert store.is_recording
    store.record_event(
        AuditEvent(
            sim_time_s=0.0,
            wall_time_ms=1700000000000,
            event_type=EventType.EPISODE_STARTED,
            message="Started booster flight recording",
            payload={"seed": 42},
        )
    )
    for idx in range(5):
        snap = _make_booster_snapshot(seq=idx, sim_time_s=idx * 0.05, altitude_m=25.0 + idx * 4.0)
        store.record_sample(snap)

    summary = store.finalize_episode()
    assert not store.is_recording
    assert summary.sample_count == 5
    assert summary.event_count == 1
    assert summary.max_altitude_m == pytest.approx(41.0)
    assert summary.vision_frames_with_lock == 5
    assert summary.propellant_remaining_kg == pytest.approx(4580.0)

    loaded_summary, rows, events = store.load_episode("ep_booster_roundtrip_001", max_points=100)
    assert loaded_summary.sample_count == 5
    assert len(rows) == 5
    assert rows[0]["legs_state"] == "LOCKED"
    assert len(events) == 1


def test_parquet_store_rejects_path_traversal(tmp_path: Path) -> None:
    """Invalid run_id strings with path separators raise EpisodeNotFoundError."""
    store = ParquetEpisodeStore(artifacts_dir=tmp_path)
    with pytest.raises(EpisodeNotFoundError):
        store.load_episode("../etc/passwd", max_points=10)
