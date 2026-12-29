"""Headless 6-DoF MuJoCo Mission Builder scenario runner producing replayable Parquet episodes."""

from __future__ import annotations

import math
import re
import time
from dataclasses import dataclass
from datetime import UTC, datetime

from sim_core.application.avionics_bus import AvionicsBusModel
from sim_core.application.landing_monitor import LandingQualityMonitor
from sim_core.config.models import AppConfig
from sim_core.domain.entities import (
    AuditEvent,
    EpisodeMetadata,
    EpisodeSummary,
    PerformanceMetrics,
    TelemetrySnapshot,
)
from sim_core.domain.enums import EventType, FlightMode, ReentryPhase
from sim_core.domain.ports import EpisodeRecorderPort, PhysicsEnginePort
from sim_core.domain.value_objects import BoosterCommand, RangeSafetyStatus

_ASDS_OCISLY_CENTER_X_M = 120_000.0
_ASDS_OCISLY_CENTER_Y_M = 0.0
_SLUG_RE = re.compile(r"[^a-z0-9]+")


@dataclass(frozen=True)
class MissionScenarioSpec:
    """Typed custom Mission Builder scenario parameters."""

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


def _slugify_mission_name(name: str) -> str:
    """Convert arbitrary user mission name into a safe run_id slug."""
    slug = _SLUG_RE.sub("_", name.lower()).strip("_")
    return (slug[:28] or "custom_mission").strip("_")


def run_headless_mission_scenario(
    config: AppConfig,
    physics: PhysicsEnginePort,
    store: EpisodeRecorderPort,
    spec: MissionScenarioSpec,
    max_sim_duration_s: float = 240.0,
) -> EpisodeSummary:
    """Run a closed-loop 6-DoF MuJoCo flight from custom initial conditions and save Parquet."""
    bus_model = AvionicsBusModel(bus_config=config.sensors.avionics_bus)
    landing_monitor = LandingQualityMonitor(
        landing_config=config.simulation.landing,
        pad_config=config.landing_zone.landing_pad,
    )

    try:
        target_pad = "ASDS-01" if spec.target_pad.upper() == "ASDS-01" else "LZ-1"
        pad_x = _ASDS_OCISLY_CENTER_X_M if target_pad == "ASDS-01" else 0.0
        pad_y = _ASDS_OCISLY_CENTER_Y_M if target_pad == "ASDS-01" else 0.0

        physics.reset(spec.seed)
        physics.set_environment(
            wind_east_mps=spec.wind_east_mps,
            wind_north_mps=spec.wind_north_mps,
            wind_shear_scale=spec.wind_shear_scale,
            turbulence_intensity=spec.turbulence_intensity,
            sea_state=spec.sea_state,
            target_pad=target_pad,
        )
        eng_cfg = spec.engine_config if spec.engine_config in (1, 3, 9) else 1
        physics.set_engine_config(eng_cfg, spec.engine_out_index)

        # Ensure generous propellant budget scaled from max reentry capacity + user %
        max_prop = config.booster.mass.max_reentry_propellant_kg
        prop_kg = max(600.0, max_prop * (max(5.0, min(100.0, spec.propellant_pct)) / 100.0))
        base_com_z = config.booster.spawn.testbench_com_z_m
        start_x = pad_x + spec.offset_east_m
        start_y = pad_y + spec.offset_north_m
        start_z = base_com_z + max(0.0, spec.altitude_m)

        physics.set_initial_flight_state(
            position_xyz=(start_x, start_y, start_z),
            velocity_xyz=(spec.vx_mps, spec.vy_mps, spec.vz_mps),
            pitch_rad=math.radians(spec.pitch_deg),
            legs_deployed=spec.legs_deployed,
            propellant_kg=prop_kg,
            grid_fins_deployed=spec.grid_fins_deployed,
        )
        physics.set_attitude_override(False)
        physics.set_sas_mode("STABILITY")

        stamp = datetime.now(tz=UTC).strftime("%Y%m%d_%H%M%S")
        slug = _slugify_mission_name(spec.name)
        run_id = f"mission_{slug}_{stamp}"
        store.start_episode(
            EpisodeMetadata(
                run_id=run_id,
                schema_version=config.simulation.schema_version,
                mission_name=spec.name.strip() or f"Custom {target_pad} Mission",
                seed=spec.seed,
                config_hash=config.config_hash,
                created_at_utc=datetime.now(tz=UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
            )
        )
        wall_ms0 = int(time.time() * 1000)
        store.record_event(
            AuditEvent(
                sim_time_s=0.0,
                wall_time_ms=wall_ms0,
                event_type=EventType.PHASE_TRANSITION,
                message=(
                    f"Mission '{spec.name}' initialized at {spec.altitude_m:.0f}m AGL "
                    f"(target {target_pad}, wind {spec.wind_east_mps:+.1f}E/{spec.wind_north_mps:+.1f}N m/s, "
                    f"sea state {spec.sea_state:.1f})."
                ),
                payload={
                    "phase": "MISSION_START",
                    "target_pad": target_pad,
                    "altitude_m": round(spec.altitude_m, 1),
                    "engine_config": eng_cfg,
                },
            )
        )

        dt = config.simulation.timing.physics_dt_s
        record_stride = max(1, int(round(0.1 / dt)))  # 10 Hz clean replay density
        max_steps = int(max_sim_duration_s / dt)
        g0 = config.booster.propulsion.standard_gravity_mps2
        tb = config.simulation.testbench_control
        max_h_cmd = tb.max_horizontal_vel_mps

        fins_deployed = spec.grid_fins_deployed
        legs_deployed = spec.legs_deployed
        entry_burn_logged = False
        landing_burn_logged = False
        landed_hold_s = 0.0
        seq = 0

        for step_idx in range(max_steps):
            state = physics.read_booster_state()
            prop = physics.read_propulsion()
            aero = physics.read_aerothermal()
            surf = physics.read_control_surfaces()
            od = physics.read_ocean_deck()

            agl = state.agl_m
            dx = pad_x - state.pose.position.x
            dy = pad_y - state.pose.position.y
            dist_pad = math.hypot(dx, dy)
            vx, vy, vz = state.twist.linear.x, state.twist.linear.y, state.twist.linear.z
            speed = math.hypot(vx, vy, vz)
            t_sim = state.sim_time_s

            # Unfold grid fins automatically during upper atmosphere entry if stowed
            if not fins_deployed and agl < 55_000.0 and vz < -5.0:
                fins_deployed = True
                physics.set_grid_fins_deployed(True)
                store.record_event(
                    AuditEvent(
                        sim_time_s=round(t_sim, 3),
                        wall_time_ms=wall_ms0 + int(t_sim * 1000),
                        event_type=EventType.GRID_FINS_DEPLOYED,
                        message="Titanium grid fins unfolded for aerodynamic glide.",
                        payload={"phase": "GRID_FINS_DEPLOY", "agl_m": round(agl, 1)},
                    )
                )

            # Deploy 4 landing legs cleanly below 165 m AGL
            if not legs_deployed and agl < 165.0 and vz < -1.0:
                legs_deployed = True
                physics.set_legs_deployed(True)
                store.record_event(
                    AuditEvent(
                        sim_time_s=round(t_sim, 3),
                        wall_time_ms=wall_ms0 + int(t_sim * 1000),
                        event_type=EventType.LEGS_DEPLOYED,
                        message="4 carbon-fiber landing legs deployed and locked.",
                        payload={"phase": "LEG_DEPLOY", "agl_m": round(agl, 1)},
                    )
                )

            # Closed-loop GNC guidance:
            # 1) Entry burn if supersonic high-alt descent (Mach > 2.2 & AGL < 42 km)
            # 2) Aerodynamic glide with lateral diversion toward pad
            # 3) Terminal Hoverslam landing burn computing exact stopping distance
            max_single_t = config.booster.propulsion.max_thrust_sl_n
            healthy = max(1, prop.active_engines)
            avail_a_net = max(4.0, (max_single_t * healthy) / max(1000.0, prop.total_mass_kg) - g0)
            stop_dist_m = (vz * vz) / (2.0 * avail_a_net * 0.72) if vz < 0.0 else 0.0

            touchdown_done = (agl <= 0.45 and abs(vz) < 0.75 and speed < 1.8) or (
                any(surf.leg_contacts) and abs(vz) < 0.85
            )
            if touchdown_done:
                landed_hold_s += dt
                cmd = BoosterCommand.zero()
                phase = ReentryPhase.TOUCHDOWN_LANDED
                prop_disabled = True
            elif aero.mach > 2.1 and agl < 42_000.0 and vz < -120.0:
                # Retrograde Entry Burn
                if not entry_burn_logged:
                    entry_burn_logged = True
                    store.record_event(
                        AuditEvent(
                            sim_time_s=round(t_sim, 3),
                            wall_time_ms=wall_ms0 + int(t_sim * 1000),
                            event_type=EventType.PHASE_TRANSITION,
                            message="Supersonic Entry Burn ignited for thermal load reduction.",
                            payload={"phase": "ENTRY_BURN", "mach": round(aero.mach, 2)},
                        )
                    )
                physics.set_sas_mode("RETROGRADE")
                cmd = BoosterCommand(throttle_cmd=0.72)
                phase = ReentryPhase.ENTRY_BURN
                prop_disabled = False
            elif agl <= max(95.0, stop_dist_m * 1.38) and vz < -0.5:
                # Closed-loop Hoverslam & Precision Divert Guidance
                if not landing_burn_logged:
                    landing_burn_logged = True
                    store.record_event(
                        AuditEvent(
                            sim_time_s=round(t_sim, 3),
                            wall_time_ms=wall_ms0 + int(t_sim * 1000),
                            event_type=EventType.PHASE_TRANSITION,
                            message=f"Terminal Landing Burn ignited toward {target_pad}.",
                            payload={"phase": "LANDING_BURN", "agl_m": round(agl, 1)},
                        )
                    )
                physics.set_sas_mode("STABILITY")
                # Desired vertical descent profile: smooth exponential flare to -0.85 m/s at touchdown
                t_go = max(0.8, agl / max(4.0, abs(vz)))
                if agl < 8.0:
                    vz_des = -0.85
                elif agl < 60.0:
                    vz_des = -min(16.0, 0.85 + 0.25 * agl)
                else:
                    vz_des = -min(95.0, math.sqrt(2.0 * avail_a_net * 0.58 * agl))

                # Proportional horizontal guidance toward pad center, killing lateral velocity near deck
                if agl < 6.0 and dist_pad < 6.0:
                    vx_des = max(-2.5, min(2.5, 0.45 * dx))
                    vy_des = max(-2.5, min(2.5, 0.45 * dy))
                else:
                    vx_des = max(-65.0, min(65.0, (dx / max(2.2, t_go)) * 1.25))
                    vy_des = max(-65.0, min(65.0, (dy / max(2.2, t_go)) * 1.25))

                az_cmd = g0 + 1.85 * (vz_des - vz)
                ax_cmd = 1.15 * (vx_des - vx)
                ay_cmd = 1.15 * (vy_des - vy)

                # Convert desired horizontal acceleration to body pitch/roll via command vx/vy
                max_tilt = tb.max_tilt_rad
                tilt_x = max(-max_tilt, min(max_tilt, math.atan2(ax_cmd, max(4.0, az_cmd))))
                tilt_y = max(-max_tilt, min(max_tilt, math.atan2(ay_cmd, max(4.0, az_cmd))))
                cmd_vx_norm = (tilt_x / max_tilt) * max_h_cmd
                cmd_vy_norm = (tilt_y / max_tilt) * max_h_cmd

                total_a_req = math.hypot(ax_cmd, ay_cmd, max(0.0, az_cmd))
                max_a_avail = (max_single_t * healthy) / max(1000.0, prop.total_mass_kg)
                throttle = max(0.05, min(1.0, total_a_req / max(1.0, max_a_avail)))
                cmd = BoosterCommand(
                    vx_mps=cmd_vx_norm,
                    vy_mps=cmd_vy_norm,
                    vz_mps=0.0,
                    yaw_rate_radps=0.0,
                    throttle_cmd=throttle,
                )
                phase = (
                    ReentryPhase.LEG_DEPLOY_TERMINAL
                    if agl < 90.0
                    else ReentryPhase.LANDING_BURN_HOVERSLAM
                )
                prop_disabled = False
            else:
                # Aerodynamic Glide / Coast toward target pad
                physics.set_sas_mode("STABILITY")
                t_est = max(4.0, agl / max(15.0, abs(vz)))
                vx_err = (dx / t_est) - vx
                vy_err = (dy / t_est) - vy
                cmd_vx_norm = max(-max_h_cmd, min(max_h_cmd, vx_err * 0.25))
                cmd_vy_norm = max(-max_h_cmd, min(max_h_cmd, vy_err * 0.25))
                cmd = BoosterCommand(vx_mps=cmd_vx_norm, vy_mps=cmd_vy_norm, throttle_cmd=0.0)
                phase = ReentryPhase.AERO_GLIDE if agl < 45_000.0 else ReentryPhase.PRE_ENTRY
                prop_disabled = False

            next_state = physics.step(command=cmd, propulsion_disabled=prop_disabled)
            next_surf = physics.read_control_surfaces()
            landing_ev = landing_monitor.update(next_state, next_surf)
            if landing_ev is not None:
                # Re-evaluate pad distance against chosen target pad (LZ-1 or ASDS-01)
                err_m = round(
                    math.hypot(next_state.pose.position.x - pad_x, next_state.pose.position.y - pad_y),
                    3,
                )
                on_target = err_m <= (42.0 if target_pad == "ASDS-01" else config.landing_zone.landing_pad.landing_tolerance_radius_m)
                ev_type = (
                    EventType.SOFT_LANDING
                    if landing_ev.classification == EventType.SOFT_LANDING.value
                    else (
                        EventType.CRUSH_CORE_TRIPPED
                        if landing_ev.classification == EventType.CRUSH_CORE_TRIPPED.value
                        else (
                            EventType.TIP_OVER
                            if landing_ev.classification == EventType.TIP_OVER.value
                            else EventType.HARD_LANDING
                        )
                    )
                )
                store.record_event(
                    AuditEvent(
                        sim_time_s=round(next_state.sim_time_s, 3),
                        wall_time_ms=wall_ms0 + int(next_state.sim_time_s * 1000),
                        event_type=ev_type,
                        message=(
                            f"{landing_ev.classification} on {target_pad}: "
                            f"vz={landing_ev.impact_vz_mps:.2f} m/s, err={err_m:.2f} m."
                        ),
                        payload={
                            "phase": "TOUCHDOWN",
                            "classification": landing_ev.classification,
                            "landing_error_m": err_m,
                            "on_pad": on_target,
                        },
                    )
                )

            if step_idx % record_stride == 0 or landed_hold_s >= 2.0:
                seq += 1
                next_prop = physics.read_propulsion()
                next_aero = physics.read_aerothermal()
                next_imu = physics.read_imu()
                next_radar = physics.read_radar_altimeter()
                next_od = physics.read_ocean_deck()
                bus_sample = bus_model.evaluate(
                    propulsion_armed=not prop_disabled, propulsion=next_prop
                )
                snap = TelemetrySnapshot(
                    run_id=run_id,
                    seq=seq,
                    sim_time_s=next_state.sim_time_s,
                    wall_time_ms=wall_ms0 + int(next_state.sim_time_s * 1000),
                    mode=FlightMode.AUTONOMOUS,
                    reentry_phase=phase,
                    recording=True,
                    booster=next_state,
                    propulsion=next_prop,
                    aerothermal=next_aero,
                    surfaces=next_surf,
                    imu=next_imu,
                    radar_altimeter=next_radar,
                    avionics_bus=bus_sample,
                    command_applied=cmd,
                    safety=RangeSafetyStatus(
                        fts_active=False,
                        corridor_clamped=False,
                        deadman_expired=False,
                        propellant_depleted=next_prop.propellant_mass_kg <= 0.0,
                        propulsion_armed=True,
                        attitude_override=False,
                        sas_mode="STABILITY",
                    ),
                    last_landing=landing_monitor.last_landing,
                    performance=PerformanceMetrics(
                        sim_rtf=1.0,
                        physics_hz=1.0 / dt,
                        camera_fps=0.0,
                        jpeg_quality=80,
                        telemetry_encoding="parquet",
                    ),
                    ocean_deck=next_od,
                )
                store.record_sample(snap)

            if landed_hold_s >= 2.0:
                break

        return store.finalize_episode()
    finally:
        physics.close()
