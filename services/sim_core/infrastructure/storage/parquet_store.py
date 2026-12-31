"""Apache Parquet + JSONL + Summary JSON Flight Data Recorder persistence adapter."""

from __future__ import annotations

from concurrent.futures import Future, ThreadPoolExecutor
import json
import re
from pathlib import Path
from typing import Final

import pyarrow as pa
import pyarrow.parquet as pq

from sim_core.config.constants import (
    EPISODES_SUBDIR,
    EVENTS_FILENAME,
    SUMMARY_FILENAME,
    TELEMETRY_FILENAME,
)
from sim_core.domain.entities import (
    AuditEvent,
    EpisodeMetadata,
    EpisodeSummary,
    TelemetrySnapshot,
)
from sim_core.domain.enums import EventType
from sim_core.domain.exceptions import EpisodeNotFoundError

_RUN_ID_PATTERN: Final[re.Pattern[str]] = re.compile(r"^[A-Za-z0-9_\-]+$")


def _validate_run_id(run_id: str) -> str:
    """Validate an episode run_id to prevent path traversal vulnerabilities."""
    if not _RUN_ID_PATTERN.match(run_id):
        raise EpisodeNotFoundError(f"Invalid episode identifier: '{run_id}'.")
    return run_id


def _snapshot_to_row(snapshot: TelemetrySnapshot) -> dict[str, object]:
    """Flatten a `TelemetrySnapshot` into a columnar Flight Data Recorder Parquet row."""
    pos = snapshot.booster.pose.position
    ori = snapshot.booster.pose.orientation
    qw, qx, qy, qz = snapshot.booster.pose.quaternion_wxyz
    lin = snapshot.booster.twist.linear
    ang = snapshot.booster.twist.angular
    acc = snapshot.imu.linear_acceleration
    gyr = snapshot.imu.angular_velocity
    cmd = snapshot.command_applied
    prop = snapshot.propulsion
    aero = snapshot.aerothermal
    surf = snapshot.surfaces

    return {
        "seq": snapshot.seq,
        "sim_time_s": snapshot.sim_time_s,
        "wall_time_ms": snapshot.wall_time_ms,
        "mode": snapshot.mode.value,
        "reentry_phase": snapshot.reentry_phase.value,
        "x": pos.x,
        "y": pos.y,
        "z": pos.z,
        "agl_m": snapshot.booster.agl_m,
        "roll": ori.roll,
        "pitch": ori.pitch,
        "yaw": ori.yaw,
        "qw": qw,
        "qx": qx,
        "qy": qy,
        "qz": qz,
        "vx": lin.x,
        "vy": lin.y,
        "vz": lin.z,
        "wx": ang.x,
        "wy": ang.y,
        "wz": ang.z,
        "total_mass_kg": prop.total_mass_kg,
        "propellant_mass_kg": prop.propellant_mass_kg,
        "propellant_pct": prop.propellant_pct,
        "com_z_from_base_m": prop.com_z_from_base_m,
        "throttle": prop.throttle,
        "thrust_kn": prop.thrust_kn,
        "isp_s": prop.isp_s,
        "tvc_pitch_deg": prop.tvc_pitch_deg,
        "tvc_yaw_deg": prop.tvc_yaw_deg,
        "engine_config": prop.engine_config,
        "active_engines": prop.active_engines,
        "engine_out_index": -1 if prop.engine_out_index is None else prop.engine_out_index,
        "slosh_x_m": prop.slosh_offset_m[0],
        "slosh_y_m": prop.slosh_offset_m[1],
        "mach": aero.mach,
        "dynamic_pressure_kpa": aero.dynamic_pressure_kpa,
        "air_density_kgpm3": aero.air_density_kgpm3,
        "aoa_retro_deg": aero.aoa_retro_deg,
        "aero_drag_kn": aero.aero_drag_kn,
        "heat_flux_kwpm2": aero.heat_flux_kwpm2,
        "tps_temp_k": aero.tps_temp_k,
        "plasma_index": aero.plasma_index,
        "plasma_frequency_ghz": aero.plasma_frequency_ghz,
        "plasma_blackout": aero.plasma_blackout,
        "g_load_axial": aero.g_load_axial,
        "wind_e_mps": aero.wind_enu_mps[0],
        "wind_n_mps": aero.wind_enu_mps[1],
        "wind_u_mps": aero.wind_enu_mps[2],
        "wind_gust_mps": aero.wind_gust_mps,
        "soot_index": aero.soot_index,
        "prandtl_glauert_index": aero.prandtl_glauert_index,
        "grid_fins_json": json.dumps(list(surf.grid_fins_deg)),
        "grid_fins_state": surf.grid_fins_state.value,
        "grid_fins_deploy_progress": surf.grid_fins_deploy_progress,
        "legs_state": surf.legs_state.value,
        "legs_deploy_progress": surf.legs_deploy_progress,
        "leg_contacts_json": json.dumps(list(surf.leg_contacts)),
        "rcs_json": json.dumps(list(surf.rcs_thrusters)),
        "leg_crush_json": json.dumps(list(surf.leg_crush_pct)),
        "crush_core_tripped": surf.crush_core_tripped,
        "target_pad": snapshot.ocean_deck.target_pad,
        "sea_state": snapshot.ocean_deck.sea_state,
        "deck_heave_m": snapshot.ocean_deck.heave_m,
        "deck_roll_rad": snapshot.ocean_deck.roll_rad,
        "deck_pitch_rad": snapshot.ocean_deck.pitch_rad,
        "deck_z_m": snapshot.ocean_deck.deck_z_m,
        "s2_present": snapshot.upper_stage.present if snapshot.upper_stage is not None else False,
        "s2_attached": snapshot.upper_stage.attached if snapshot.upper_stage is not None else False,
        "s2_x": snapshot.upper_stage.x if snapshot.upper_stage is not None else 0.0,
        "s2_y": snapshot.upper_stage.y if snapshot.upper_stage is not None else 0.0,
        "s2_z": snapshot.upper_stage.z if snapshot.upper_stage is not None else 0.0,
        "s2_qw": snapshot.upper_stage.qw if snapshot.upper_stage is not None else 1.0,
        "s2_qx": snapshot.upper_stage.qx if snapshot.upper_stage is not None else 0.0,
        "s2_qy": snapshot.upper_stage.qy if snapshot.upper_stage is not None else 0.0,
        "s2_qz": snapshot.upper_stage.qz if snapshot.upper_stage is not None else 0.0,
        "s2_mvac_throttle": snapshot.upper_stage.mvac_throttle if snapshot.upper_stage is not None else 0.0,
        "s2_fairing_sep": snapshot.upper_stage.fairing_sep_progress if snapshot.upper_stage is not None else 0.0,
        "s2_mass_kg": snapshot.upper_stage.stage2_mass_kg if snapshot.upper_stage is not None else 0.0,
        "s2_payload_kg": snapshot.upper_stage.payload_mass_kg if snapshot.upper_stage is not None else 0.0,
        "s2_sep_dist_m": snapshot.upper_stage.separation_dist_m if snapshot.upper_stage is not None else 0.0,
        "s2_vx": snapshot.upper_stage.vx if snapshot.upper_stage is not None else 0.0,
        "s2_vy": snapshot.upper_stage.vy if snapshot.upper_stage is not None else 0.0,
        "s2_vz": snapshot.upper_stage.vz if snapshot.upper_stage is not None else 0.0,
        "s2_altitude_m": snapshot.upper_stage.altitude_m if snapshot.upper_stage is not None else 0.0,
        "s2_g_load": snapshot.upper_stage.g_load if snapshot.upper_stage is not None else 0.0,
        "s2_propellant_pct": snapshot.upper_stage.propellant_pct if snapshot.upper_stage is not None else 100.0,
        "s2_sat_deploy": snapshot.upper_stage.sat_deploy_progress if snapshot.upper_stage is not None else 0.0,
        "s2_solar_deploy": snapshot.upper_stage.solar_deploy_progress if snapshot.upper_stage is not None else 0.0,
        "imu_ax": acc.x,
        "imu_ay": acc.y,
        "imu_az": acc.z,
        "imu_gx": gyr.x,
        "imu_gy": gyr.y,
        "imu_gz": gyr.z,
        "radar_alt_m": snapshot.radar_altimeter.distance_m,
        "radar_alt_valid": snapshot.radar_altimeter.valid,
        "bus_voltage_v": snapshot.avionics_bus.bus_voltage_v,
        "bus_current_a": snapshot.avionics_bus.bus_current_a,
        "cmd_vx": cmd.vx_mps,
        "cmd_vy": cmd.vy_mps,
        "cmd_vz": cmd.vz_mps,
        "cmd_yaw_rate": cmd.yaw_rate_radps,
        "fts_active": snapshot.safety.fts_active,
        "propulsion_armed": snapshot.safety.propulsion_armed,
        "attitude_override": snapshot.safety.attitude_override,
        "corridor_clamped": snapshot.safety.corridor_clamped,
        "fiducial_count": len(snapshot.fiducial_detections),
        "fiducial_ids_json": json.dumps([det.marker_id for det in snapshot.fiducial_detections]),
    }


def _summary_to_dict(summary: EpisodeSummary) -> dict[str, object]:
    """Serialize `EpisodeSummary` into a JSON-compatible dictionary."""
    return {
        "run_id": summary.metadata.run_id,
        "schema_version": summary.metadata.schema_version,
        "mission_name": summary.metadata.mission_name,
        "seed": summary.metadata.seed,
        "config_hash": summary.metadata.config_hash,
        "created_at_utc": summary.metadata.created_at_utc,
        "duration_s": summary.duration_s,
        "sample_count": summary.sample_count,
        "event_count": summary.event_count,
        "max_altitude_m": summary.max_altitude_m,
        "peak_mach": summary.peak_mach,
        "max_q_kpa": summary.max_q_kpa,
        "peak_heat_flux_kwpm2": summary.peak_heat_flux_kwpm2,
        "propellant_remaining_kg": summary.propellant_remaining_kg,
        "fts_triggered": summary.fts_triggered,
        "vision_frames_with_lock": summary.vision_frames_with_lock,
        "landing_classification": summary.landing_classification,
        "landing_impact_vz_mps": summary.landing_impact_vz_mps,
        "landing_error_m": summary.landing_error_m,
        "landed_on_pad": summary.landed_on_pad,
    }


def _summary_from_dict(data: dict[str, object]) -> EpisodeSummary:
    """Deserialize a JSON dictionary into an immutable `EpisodeSummary`."""
    metadata = EpisodeMetadata(
        run_id=str(data["run_id"]),
        schema_version=str(data["schema_version"]),
        mission_name=str(data["mission_name"]),
        seed=int(str(data["seed"])),
        config_hash=str(data["config_hash"]),
        created_at_utc=str(data["created_at_utc"]),
    )
    raw_class = data.get("landing_classification")
    raw_vz = data.get("landing_impact_vz_mps")
    raw_err = data.get("landing_error_m")
    raw_on_pad = data.get("landed_on_pad")
    return EpisodeSummary(
        metadata=metadata,
        duration_s=float(str(data["duration_s"])),
        sample_count=int(str(data["sample_count"])),
        event_count=int(str(data["event_count"])),
        max_altitude_m=float(str(data["max_altitude_m"])),
        peak_mach=float(str(data.get("peak_mach", 0.0))),
        max_q_kpa=float(str(data.get("max_q_kpa", 0.0))),
        peak_heat_flux_kwpm2=float(str(data.get("peak_heat_flux_kwpm2", 0.0))),
        propellant_remaining_kg=float(str(data.get("propellant_remaining_kg", 0.0))),
        fts_triggered=bool(data.get("fts_triggered", False)),
        vision_frames_with_lock=int(str(data.get("vision_frames_with_lock", 0))),
        landing_classification=str(raw_class) if raw_class is not None else None,
        landing_impact_vz_mps=float(str(raw_vz)) if raw_vz is not None else None,
        landing_error_m=float(str(raw_err)) if raw_err is not None else None,
        landed_on_pad=bool(raw_on_pad) if raw_on_pad is not None else None,
    )


class ParquetEpisodeStore:
    """File-backed Parquet + JSONL Flight Data Recorder implementing recorder & reader ports."""

    def __init__(self, artifacts_dir: Path, async_flush: bool = False) -> None:
        """Initialize the episode store pointing to `<artifacts_dir>/episodes/`."""
        self._episodes_dir = artifacts_dir / EPISODES_SUBDIR
        self._episodes_dir.mkdir(parents=True, exist_ok=True)
        self._async_flush = async_flush
        self._io_pool: ThreadPoolExecutor | None = (
            ThreadPoolExecutor(max_workers=1, thread_name_prefix="booster-parquet-io")
            if async_flush
            else None
        )
        self._pending_writes: list[Future[None]] = []
        self._summary_cache: dict[str, tuple[int, EpisodeSummary]] = {}
        self._active_metadata: EpisodeMetadata | None = None
        self._rows: list[dict[str, object]] = []
        self._events: list[AuditEvent] = []
        self._max_altitude_m: float = 0.0
        self._peak_mach: float = 0.0
        self._max_q_kpa: float = 0.0
        self._peak_heat_flux_kwpm2: float = 0.0
        self._propellant_remaining_kg: float = 0.0
        self._fts_triggered: bool = False
        self._vision_frames_with_lock: int = 0
        self._landing_classification: str | None = None
        self._landing_impact_vz_mps: float | None = None
        self._landing_error_m: float | None = None
        self._landed_on_pad: bool | None = None

    @property
    def is_recording(self) -> bool:
        """Return True while an episode recording buffer is active."""
        return self._active_metadata is not None

    def start_episode(self, metadata: EpisodeMetadata) -> None:
        """Begin buffering a new booster flight episode with validated metadata."""
        _validate_run_id(metadata.run_id)
        self._active_metadata = metadata
        self._rows = []
        self._events = []
        self._max_altitude_m = 0.0
        self._peak_mach = 0.0
        self._max_q_kpa = 0.0
        self._peak_heat_flux_kwpm2 = 0.0
        self._propellant_remaining_kg = 0.0
        self._fts_triggered = False
        self._vision_frames_with_lock = 0
        self._landing_classification = None
        self._landing_impact_vz_mps = None
        self._landing_error_m = None
        self._landed_on_pad = None

    def record_sample(self, snapshot: TelemetrySnapshot) -> None:
        """Buffer a telemetry snapshot if recording is active."""
        if self._active_metadata is None:
            return
        self._rows.append(_snapshot_to_row(snapshot))
        alt = snapshot.booster.pose.position.z
        if alt > self._max_altitude_m:
            self._max_altitude_m = alt
        if snapshot.aerothermal.mach > self._peak_mach:
            self._peak_mach = snapshot.aerothermal.mach
        if snapshot.aerothermal.dynamic_pressure_kpa > self._max_q_kpa:
            self._max_q_kpa = snapshot.aerothermal.dynamic_pressure_kpa
        if snapshot.aerothermal.heat_flux_kwpm2 > self._peak_heat_flux_kwpm2:
            self._peak_heat_flux_kwpm2 = snapshot.aerothermal.heat_flux_kwpm2
        self._propellant_remaining_kg = snapshot.propulsion.propellant_mass_kg
        if snapshot.safety.fts_active:
            self._fts_triggered = True
        if snapshot.fiducial_detections:
            self._vision_frames_with_lock += 1
        if snapshot.last_landing is not None:
            self._landing_classification = snapshot.last_landing.classification
            self._landing_impact_vz_mps = snapshot.last_landing.impact_vz_mps
            self._landing_error_m = snapshot.last_landing.landing_error_m
            self._landed_on_pad = snapshot.last_landing.on_pad

    def record_event(self, event: AuditEvent) -> None:
        """Buffer a discrete flight audit event if recording is active."""
        if self._active_metadata is None:
            return
        self._events.append(event)
        if event.event_type is EventType.FTS_TRIGGERED:
            self._fts_triggered = True

    def finalize_episode(self) -> EpisodeSummary:
        """Write buffered Parquet, JSONL, and summary files and close the active episode."""
        if self._active_metadata is None:
            raise RuntimeError("Cannot finalize episode: no active recording.")

        metadata = self._active_metadata
        episode_dir = self._episodes_dir / metadata.run_id
        episode_dir.mkdir(parents=True, exist_ok=True)

        duration_s = 0.0
        if len(self._rows) >= 2:
            first_t = float(str(self._rows[0]["sim_time_s"]))
            last_t = float(str(self._rows[-1]["sim_time_s"]))
            duration_s = max(0.0, last_t - first_t)
        elif len(self._rows) == 1:
            duration_s = float(str(self._rows[0]["sim_time_s"]))

        parquet_path = episode_dir / TELEMETRY_FILENAME
        events_path = episode_dir / EVENTS_FILENAME
        summary_path = episode_dir / SUMMARY_FILENAME

        summary = EpisodeSummary(
            metadata=metadata,
            duration_s=round(duration_s, 4),
            sample_count=len(self._rows),
            event_count=len(self._events),
            max_altitude_m=round(self._max_altitude_m, 4),
            peak_mach=round(self._peak_mach, 4),
            max_q_kpa=round(self._max_q_kpa, 3),
            peak_heat_flux_kwpm2=round(self._peak_heat_flux_kwpm2, 3),
            propellant_remaining_kg=round(self._propellant_remaining_kg, 2),
            fts_triggered=self._fts_triggered,
            vision_frames_with_lock=self._vision_frames_with_lock,
            landing_classification=self._landing_classification,
            landing_impact_vz_mps=self._landing_impact_vz_mps,
            landing_error_m=self._landing_error_m,
            landed_on_pad=self._landed_on_pad,
        )

        rows_snapshot = self._rows
        events_snapshot = self._events
        summary_dict = _summary_to_dict(summary)

        def _persist_bundle() -> None:
            if rows_snapshot:
                table = pa.Table.from_pylist(rows_snapshot)
            else:
                table = pa.table({"seq": pa.array([], type=pa.int64())})
            pq.write_table(table, parquet_path, compression="zstd")

            with events_path.open("w", encoding="utf-8") as handle:
                for event in events_snapshot:
                    handle.write(
                        json.dumps(
                            {
                                "sim_time_s": event.sim_time_s,
                                "wall_time_ms": event.wall_time_ms,
                                "event_type": event.event_type.value,
                                "message": event.message,
                                "payload": event.payload,
                            }
                        )
                        + "\n"
                    )

            summary_path.write_text(
                json.dumps(summary_dict, indent=2) + "\n",
                encoding="utf-8",
            )

        if self._io_pool is not None:
            self._pending_writes = [f for f in self._pending_writes if not f.done()]
            self._pending_writes.append(self._io_pool.submit(_persist_bundle))
        else:
            _persist_bundle()

        self._active_metadata = None
        self._rows = []
        self._events = []
        return summary

    def flush_pending(self) -> None:
        """Wait for any background Parquet episode writes to finish."""
        for fut in self._pending_writes:
            fut.result()
        self._pending_writes.clear()

    def close(self) -> None:
        """Flush pending writes and shut down background Parquet I/O executor."""
        self.flush_pending()
        if self._io_pool is not None:
            self._io_pool.shutdown(wait=True)
            self._io_pool = None

    def list_episodes(self) -> list[EpisodeSummary]:
        """List all persisted episodes sorted newest-first using an mtime-validated cache."""
        self.flush_pending()
        summaries: list[EpisodeSummary] = []
        if not self._episodes_dir.is_dir():
            return summaries

        seen_keys: set[str] = set()
        for child in self._episodes_dir.iterdir():
            summary_path = child / SUMMARY_FILENAME
            if not child.is_dir() or not summary_path.is_file():
                continue
            try:
                mtime_ns = summary_path.stat().st_mtime_ns
                key = child.name
                seen_keys.add(key)
                cached = self._summary_cache.get(key)
                if cached is not None and cached[0] == mtime_ns:
                    summaries.append(cached[1])
                else:
                    raw = json.loads(summary_path.read_text(encoding="utf-8"))
                    parsed = _summary_from_dict(raw)
                    self._summary_cache[key] = (mtime_ns, parsed)
                    summaries.append(parsed)
            except (OSError, json.JSONDecodeError, KeyError, ValueError):
                continue

        # Evict deleted episodes from cache
        for stale in set(self._summary_cache.keys()) - seen_keys:
            self._summary_cache.pop(stale, None)

        summaries.sort(key=lambda item: item.metadata.created_at_utc, reverse=True)
        return summaries

    def load_episode(
        self, run_id: str, max_points: int
    ) -> tuple[EpisodeSummary, list[dict[str, object]], list[AuditEvent]]:
        """Load summary, downsampled columnar telemetry rows, and audit events."""
        self.flush_pending()
        safe_id = _validate_run_id(run_id)
        episode_dir = self._episodes_dir / safe_id
        summary_path = episode_dir / SUMMARY_FILENAME
        parquet_path = episode_dir / TELEMETRY_FILENAME
        events_path = episode_dir / EVENTS_FILENAME

        if not summary_path.is_file() or not parquet_path.is_file():
            raise EpisodeNotFoundError(f"Episode '{safe_id}' not found.")

        summary = _summary_from_dict(json.loads(summary_path.read_text(encoding="utf-8")))
        table = pq.read_table(parquet_path)
        n_rows = table.num_rows
        if max_points > 0 and n_rows > max_points:
            stride = max(1, n_rows // max_points)
            indices = list(range(0, n_rows, stride))[:max_points]
            table = table.take(pa.array(indices, type=pa.int64()))
        rows: list[dict[str, object]] = table.to_pylist()

        events: list[AuditEvent] = []
        if events_path.is_file():
            for line in events_path.read_text(encoding="utf-8").splitlines():
                if not line.strip():
                    continue
                item = json.loads(line)
                events.append(
                    AuditEvent(
                        sim_time_s=float(item["sim_time_s"]),
                        wall_time_ms=int(item["wall_time_ms"]),
                        event_type=EventType(item["event_type"]),
                        message=str(item["message"]),
                        payload=dict(item.get("payload", {})),
                    )
                )

        return (summary, rows, events)
