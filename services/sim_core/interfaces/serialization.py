"""Transport serialization helpers mapping booster domain entities to JSON-safe dicts."""

from __future__ import annotations

import base64

from sim_core.config.models import AppConfig
from sim_core.domain.entities import (
    AuditEvent,
    CameraBundle,
    EpisodeSummary,
    TelemetrySnapshot,
)


def serialize_public_config(config: AppConfig) -> dict[str, object]:
    """Serialize public Falcon booster, LZ-1 pad, camera, and range-safety limits for UI."""
    sim = config.simulation
    booster = config.booster
    sensors = config.sensors
    lz = config.landing_zone
    return {
        "schema_version": sim.schema_version,
        "config_hash": config.config_hash,
        "mission_name": config.mission.name,
        "phase": config.mission.phase,
        "default_seed": config.mission.default_seed,
        "timing": {
            "physics_dt_s": sim.timing.physics_dt_s,
            "telemetry_rate_hz": sim.timing.telemetry_rate_hz,
            "camera_rate_hz": sim.timing.camera_rate_hz,
            "max_episode_duration_s": sim.timing.max_episode_duration_s,
            "command_deadman_timeout_s": sim.timing.command_deadman_timeout_s,
        },
        "testbench_control": {
            "max_horizontal_vel_mps": sim.testbench_control.max_horizontal_vel_mps,
            "max_vertical_vel_mps": sim.testbench_control.max_vertical_vel_mps,
            "max_yaw_rate_radps": sim.testbench_control.max_yaw_rate_radps,
            "default_speed_scale": sim.testbench_control.default_speed_scale,
            "min_speed_scale": sim.testbench_control.min_speed_scale,
            "max_speed_scale": sim.testbench_control.max_speed_scale,
        },
        "corridor_geofence": {
            "min_x_m": sim.corridor_geofence.min_x_m,
            "max_x_m": sim.corridor_geofence.max_x_m,
            "min_y_m": sim.corridor_geofence.min_y_m,
            "max_y_m": sim.corridor_geofence.max_y_m,
            "min_z_m": sim.corridor_geofence.min_z_m,
            "max_z_m": sim.corridor_geofence.max_z_m,
        },
        "booster": {
            "total_height_m": booster.geometry.total_height_m,
            "fuselage_radius_m": booster.geometry.fuselage_radius_m,
            "octaweb_height_m": booster.geometry.octaweb_height_m,
            "interstage_height_m": booster.geometry.interstage_height_m,
            "nozzle_length_m": booster.geometry.nozzle_length_m,
            "nozzle_exit_radius_m": booster.geometry.nozzle_exit_radius_m,
            "com_z_wet_from_base_m": booster.geometry.com_z_wet_from_base_m,
            "dry_mass_kg": booster.mass.dry_mass_kg,
            "initial_propellant_kg": booster.mass.testbench_propellant_kg,
            "max_thrust_sl_kn": round(booster.propulsion.max_thrust_sl_n * 1e-3, 1),
            "tvc_max_gimbal_deg": booster.propulsion.tvc_max_gimbal_deg,
            "grid_fin_z_from_com_m": booster.surfaces.grid_fin_z_from_com_m,
            "grid_fin_span_m": booster.surfaces.grid_fin_span_m,
            "grid_fin_chord_m": booster.surfaces.grid_fin_chord_m,
            "grid_fin_max_deflection_deg": booster.surfaces.grid_fin_max_deflection_deg,
            "leg_hinge_z_from_com_m": booster.landing_legs.hinge_z_from_com_m,
            "leg_hinge_radial_offset_m": booster.landing_legs.hinge_radial_offset_m,
            "leg_length_m": booster.landing_legs.leg_length_m,
            "leg_deployed_angle_deg": booster.landing_legs.deployed_angle_from_vertical_deg,
            "leg_stowed_angle_deg": booster.landing_legs.stowed_angle_from_vertical_deg,
            "footpad_radius_m": booster.landing_legs.footpad_radius_m,
        },
        "earth_map": {
            "site_label": lz.earth_map.site_label,
            "origin_lat_deg": lz.earth_map.origin_lat_deg,
            "origin_lon_deg": lz.earth_map.origin_lon_deg,
            "local_extent_m": lz.earth_map.local_extent_m,
            "mid_extent_m": lz.earth_map.mid_extent_m,
            "regional_extent_m": lz.earth_map.regional_extent_m,
            "peninsula_extent_m": lz.earth_map.peninsula_extent_m,
            "continental_extent_m": lz.earth_map.continental_extent_m,
        },
        "landing_pad": {
            "name": lz.landing_pad.name,
            "radius_m": lz.landing_pad.radius_m,
            "thickness_m": lz.landing_pad.thickness_m,
            "center_m": list(lz.landing_pad.center_m),
            "landing_tolerance_radius_m": lz.landing_pad.landing_tolerance_radius_m,
            "outer_ring_radius_ratio": lz.landing_pad.outer_ring_radius_ratio,
            "inner_ring_radius_ratio": lz.landing_pad.inner_ring_radius_ratio,
            "x_emblem_half_ratio": lz.landing_pad.x_emblem_half_ratio,
            "macro_marker_ids": list(sensors.pad_fiducials.macro_marker_ids),
            "micro_marker_ids": list(sensors.pad_fiducials.micro_marker_ids),
            "all_marker_ids": list(sensors.pad_fiducials.all_marker_ids),
            "macro_marker_offset_ratio": lz.landing_pad.macro_marker_offset_ratio,
            "macro_marker_size_ratio": lz.landing_pad.macro_marker_size_ratio,
            "micro_marker_offset_ratio": lz.landing_pad.micro_marker_offset_ratio,
            "micro_marker_size_ratio": lz.landing_pad.micro_marker_size_ratio,
        },
        "cameras": {
            "interstage": {
                "width_px": sensors.interstage_camera.width_px,
                "height_px": sensors.interstage_camera.height_px,
                "fovy_deg": sensors.interstage_camera.fovy_deg,
            },
            "belly": {
                "width_px": sensors.belly_camera.width_px,
                "height_px": sensors.belly_camera.height_px,
                "fovy_deg": sensors.belly_camera.fovy_deg,
            },
        },
        "avionics_bus": {
            "nominal_bus_voltage_v": sensors.avionics_bus.nominal_bus_voltage_v,
            "full_bus_voltage_v": sensors.avionics_bus.full_bus_voltage_v,
            "min_bus_voltage_v": sensors.avionics_bus.min_bus_voltage_v,
            "low_propellant_warning_pct": sensors.avionics_bus.low_propellant_warning_pct,
            "critical_propellant_pct": sensors.avionics_bus.critical_propellant_pct,
        },
    }


def serialize_telemetry(snapshot: TelemetrySnapshot) -> dict[str, object]:
    """Convert an immutable `TelemetrySnapshot` into a JSON-serializable dictionary."""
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
        "run_id": snapshot.run_id,
        "seq": snapshot.seq,
        "sim_time_s": round(snapshot.sim_time_s, 4),
        "wall_time_ms": snapshot.wall_time_ms,
        "mode": snapshot.mode.value,
        "reentry_phase": snapshot.reentry_phase.value,
        "recording": snapshot.recording,
        "pose": {
            "x": round(pos.x, 4),
            "y": round(pos.y, 4),
            "z": round(pos.z, 4),
            "agl_m": round(snapshot.booster.agl_m, 4),
            "roll": round(ori.roll, 4),
            "pitch": round(ori.pitch, 4),
            "yaw": round(ori.yaw, 4),
            "qw": round(qw, 5),
            "qx": round(qx, 5),
            "qy": round(qy, 5),
            "qz": round(qz, 5),
        },
        "velocity": {
            "vx": round(lin.x, 4),
            "vy": round(lin.y, 4),
            "vz": round(lin.z, 4),
            "wx": round(ang.x, 4),
            "wy": round(ang.y, 4),
            "wz": round(ang.z, 4),
        },
        "propulsion": {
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
            "engine_out_index": prop.engine_out_index,
            "slosh_offset_m": list(prop.slosh_offset_m),
        },
        "aerothermal": {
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
            "wind_enu_mps": list(aero.wind_enu_mps),
            "wind_gust_mps": aero.wind_gust_mps,
            "soot_index": aero.soot_index,
            "prandtl_glauert_index": aero.prandtl_glauert_index,
        },
        "surfaces": {
            "grid_fins_deg": list(surf.grid_fins_deg),
            "grid_fins_state": surf.grid_fins_state.value,
            "grid_fins_deploy_progress": surf.grid_fins_deploy_progress,
            "legs_state": surf.legs_state.value,
            "legs_deploy_progress": surf.legs_deploy_progress,
            "leg_contacts": list(surf.leg_contacts),
            "rcs_thrusters": list(surf.rcs_thrusters),
            "leg_crush_pct": list(surf.leg_crush_pct),
            "crush_core_tripped": surf.crush_core_tripped,
        },
        "imu": {
            "ax": round(acc.x, 4),
            "ay": round(acc.y, 4),
            "az": round(acc.z, 4),
            "gx": round(gyr.x, 4),
            "gy": round(gyr.y, 4),
            "gz": round(gyr.z, 4),
        },
        "radar_altimeter": {
            "distance_m": round(snapshot.radar_altimeter.distance_m, 4),
            "valid": snapshot.radar_altimeter.valid,
        },
        "avionics_bus": {
            "bus_voltage_v": snapshot.avionics_bus.bus_voltage_v,
            "bus_current_a": snapshot.avionics_bus.bus_current_a,
            "propellant_pct": snapshot.avionics_bus.propellant_pct,
            "low_propellant_warning": snapshot.avionics_bus.low_propellant_warning,
            "critical_propellant": snapshot.avionics_bus.critical_propellant,
        },
        "command_applied": {
            "vx_mps": round(cmd.vx_mps, 4),
            "vy_mps": round(cmd.vy_mps, 4),
            "vz_mps": round(cmd.vz_mps, 4),
            "yaw_rate_radps": round(cmd.yaw_rate_radps, 4),
            "throttle_cmd": round(cmd.throttle_cmd, 4),
        },
        "safety": {
            "fts_active": snapshot.safety.fts_active,
            "corridor_clamped": snapshot.safety.corridor_clamped,
            "deadman_expired": snapshot.safety.deadman_expired,
            "propellant_depleted": snapshot.safety.propellant_depleted,
            "propulsion_armed": snapshot.safety.propulsion_armed,
            "attitude_override": snapshot.safety.attitude_override,
            "sas_mode": snapshot.safety.sas_mode,
        },
        "last_landing": (
            {
                "classification": snapshot.last_landing.classification,
                "impact_vz_mps": snapshot.last_landing.impact_vz_mps,
                "tilt_deg": snapshot.last_landing.tilt_deg,
                "landing_error_m": snapshot.last_landing.landing_error_m,
                "on_pad": snapshot.last_landing.on_pad,
                "legs_locked": snapshot.last_landing.legs_locked,
                "sim_time_s": snapshot.last_landing.sim_time_s,
            }
            if snapshot.last_landing is not None
            else None
        ),
        "performance": {
            "sim_rtf": snapshot.performance.sim_rtf,
            "physics_hz": snapshot.performance.physics_hz,
            "camera_fps": snapshot.performance.camera_fps,
            "jpeg_quality": snapshot.performance.jpeg_quality,
            "telemetry_encoding": snapshot.performance.telemetry_encoding,
        },
        "ocean_deck": {
            "target_pad": snapshot.ocean_deck.target_pad,
            "sea_state": snapshot.ocean_deck.sea_state,
            "heave_m": snapshot.ocean_deck.heave_m,
            "roll_rad": snapshot.ocean_deck.roll_rad,
            "pitch_rad": snapshot.ocean_deck.pitch_rad,
            "deck_z_m": snapshot.ocean_deck.deck_z_m,
        },
        "upper_stage": (
            {
                "present": snapshot.upper_stage.present,
                "attached": snapshot.upper_stage.attached,
                "x": round(snapshot.upper_stage.x, 4),
                "y": round(snapshot.upper_stage.y, 4),
                "z": round(snapshot.upper_stage.z, 4),
                "qw": round(snapshot.upper_stage.qw, 5),
                "qx": round(snapshot.upper_stage.qx, 5),
                "qy": round(snapshot.upper_stage.qy, 5),
                "qz": round(snapshot.upper_stage.qz, 5),
                "mvac_throttle": round(snapshot.upper_stage.mvac_throttle, 4),
                "fairing_sep_progress": round(snapshot.upper_stage.fairing_sep_progress, 4),
                "stage2_mass_kg": round(snapshot.upper_stage.stage2_mass_kg, 2),
                "payload_mass_kg": round(snapshot.upper_stage.payload_mass_kg, 2),
                "separation_dist_m": round(snapshot.upper_stage.separation_dist_m, 3),
                "vx": round(snapshot.upper_stage.vx, 3),
                "vy": round(snapshot.upper_stage.vy, 3),
                "vz": round(snapshot.upper_stage.vz, 3),
                "altitude_m": round(snapshot.upper_stage.altitude_m, 2),
                "g_load": round(snapshot.upper_stage.g_load, 3),
                "propellant_pct": round(snapshot.upper_stage.propellant_pct, 2),
                "sat_deploy_progress": round(snapshot.upper_stage.sat_deploy_progress, 4),
                "solar_deploy_progress": round(snapshot.upper_stage.solar_deploy_progress, 4),
            }
            if snapshot.upper_stage is not None
            else None
        ),
        "fiducials": [
            {
                "marker_id": det.marker_id,
                "tier": det.tier,
                "center_px": [round(det.center_px[0], 1), round(det.center_px[1], 1)],
                "corners_px": [[round(pt[0], 1), round(pt[1], 1)] for pt in det.corners_px],
                "corner_count": len(det.corners_px),
            }
            for det in snapshot.fiducial_detections
        ],
    }


def serialize_camera_bundle(bundle: CameraBundle) -> dict[str, object]:
    """Convert an immutable `CameraBundle` into base64-encoded JSON payload."""
    return {
        "run_id": bundle.run_id,
        "seq": bundle.seq,
        "sim_time_s": round(bundle.sim_time_s, 4),
        "interstage": {
            "camera_id": bundle.interstage.camera_id.value,
            "width_px": bundle.interstage.width_px,
            "height_px": bundle.interstage.height_px,
            "jpeg_b64": base64.b64encode(bundle.interstage.jpeg_bytes).decode("ascii"),
        },
        "belly": {
            "camera_id": bundle.belly.camera_id.value,
            "width_px": bundle.belly.width_px,
            "height_px": bundle.belly.height_px,
            "jpeg_b64": base64.b64encode(bundle.belly.jpeg_bytes).decode("ascii"),
        },
        "fiducials": [
            {
                "marker_id": det.marker_id,
                "tier": det.tier,
                "center_px": [round(det.center_px[0], 1), round(det.center_px[1], 1)],
                "corners_px": [[round(pt[0], 1), round(pt[1], 1)] for pt in det.corners_px],
                "corner_count": len(det.corners_px),
            }
            for det in bundle.fiducial_detections
        ],
    }


def serialize_camera_bundle_binary(bundle: CameraBundle) -> dict[str, object]:
    """Convert a `CameraBundle` into a binary MessagePack-ready dict (zero Base64 overhead)."""
    return {
        "run_id": bundle.run_id,
        "seq": bundle.seq,
        "sim_time_s": round(bundle.sim_time_s, 4),
        "interstage": {
            "camera_id": bundle.interstage.camera_id.value,
            "width_px": bundle.interstage.width_px,
            "height_px": bundle.interstage.height_px,
            "jpeg_bytes": bundle.interstage.jpeg_bytes,
        },
        "belly": {
            "camera_id": bundle.belly.camera_id.value,
            "width_px": bundle.belly.width_px,
            "height_px": bundle.belly.height_px,
            "jpeg_bytes": bundle.belly.jpeg_bytes,
        },
        "fiducials": [
            {
                "marker_id": det.marker_id,
                "tier": det.tier,
                "center_px": [round(det.center_px[0], 1), round(det.center_px[1], 1)],
                "corners_px": [[round(pt[0], 1), round(pt[1], 1)] for pt in det.corners_px],
                "corner_count": len(det.corners_px),
            }
            for det in bundle.fiducial_detections
        ],
    }


def serialize_episode_summary(summary: EpisodeSummary) -> dict[str, object]:
    """Serialize an `EpisodeSummary` into a flat JSON-friendly dict."""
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


def serialize_audit_event(event: AuditEvent) -> dict[str, object]:
    """Serialize an `AuditEvent` into a JSON-friendly dictionary."""
    return {
        "sim_time_s": round(event.sim_time_s, 4),
        "wall_time_ms": event.wall_time_ms,
        "event_type": event.event_type.value,
        "message": event.message,
        "payload": dict(event.payload),
    }
