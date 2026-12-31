"use client";

import { useEffect, useRef } from "react";

import { AerospaceAudioEngine, type CalloutId } from "@/lib/audio/aerospaceAudio";
import { computeRocketTiltDeg, isAtlanticOceanEnu } from "@/lib/avionics";
import type { AuditEvent, TelemetryFrame } from "@/lib/contracts";
import { getActiveMerlinEngines } from "@/lib/units";

function phaseToCalloutSpec(
  title: string
): { kind: "milestone" | "orbit" | "touchdown"; id: CalloutId } | null {
  const u = title.toUpperCase();
  if (u.includes("TOUCHDOWN")) return { kind: "touchdown", id: "touchdown" };
  if (u.includes("SECO")) return { kind: "orbit", id: "seco_orbit" };
  if (u.includes("SATELLITE")) return { kind: "orbit", id: "sat_deploy" };
  if (u.includes("SOLAR")) return { kind: "orbit", id: "solar_deploy" };
  if (u.includes("FAIRING")) return { kind: "orbit", id: "fairing_sep" };
  if (u.includes("LIFTOFF")) return { kind: "milestone", id: "liftoff" };
  if (u.includes("STAGE SEP")) return { kind: "milestone", id: "stage_sep" };
  if (u.includes("MVAC") || u.includes("SES-1")) return { kind: "milestone", id: "mvac_ign" };
  if (u.includes("BOOSTBACK")) return { kind: "milestone", id: "boostback" };
  if (u.includes("ENTRY BURN")) return { kind: "milestone", id: "entry_burn" };
  if (u.includes("HOVERSLAM") || u.includes("LANDING BURN")) {
    return { kind: "milestone", id: "landing_burn" };
  }
  return null;
}

/**
 * Connects live or replay booster telemetry and phase milestones to the zero-asset
 * procedural WebAudio engine. Muted by default (`enabled = false`) for 0% idle CPU.
 */
export function useAerospaceAudio(
  enabled: boolean,
  telemetry: TelemetryFrame | null,
  isPlaying: boolean,
  events?: AuditEvent[]
): void {
  const engineRef = useRef<AerospaceAudioEngine | null>(null);
  const lastPhaseEventKeyRef = useRef<string>("");
  const crashStateRef = useRef<{
    runId: string;
    lastSimT: number;
    prevAgl: number;
    prevVz: number;
    prevSpd: number;
    crashed: boolean;
  }>({ runId: "", lastSimT: -1, prevAgl: 0, prevVz: 0, prevSpd: 0, crashed: false });

  useEffect(() => {
    const engine = new AerospaceAudioEngine();
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  useEffect(() => {
    engineRef.current?.setEnabled(enabled);
  }, [enabled]);

  useEffect(() => {
    const engine = engineRef.current;
    if (!engine || !telemetry) return;

    const armed = telemetry.safety.propulsion_armed && !telemetry.safety.fts_active;
    const burn = getActiveMerlinEngines(
      telemetry.propulsion.thrust_kn,
      telemetry.propulsion.throttle,
      armed,
      telemetry.propulsion.engine_config,
      telemetry.propulsion.engine_out_index
    );
    const rcsArr = telemetry.surfaces.rcs_thrusters ?? [];
    let maxRcs = 0;
    for (let i = 0; i < rcsArr.length; i++) {
      if (rcsArr[i] > maxRcs) maxRcs = rcsArr[i];
    }

    engine.update({
      simTimeS: telemetry.sim_time_s,
      runId: telemetry.run_id,
      altitudeM: Math.max(0, telemetry.pose.agl_m),
      vzMps: telemetry.velocity.vz,
      mach: telemetry.aerothermal.mach,
      dynamicPressureKpa: telemetry.aerothermal.dynamic_pressure_kpa,
      throttle: telemetry.propulsion.throttle,
      activeEngines: burn.activeCount,
      mvacThrottle: telemetry.upper_stage?.mvac_throttle ?? 0,
      rcsLevel: maxRcs,
      legsLocked: telemetry.surfaces.legs_state === "LOCKED",
      reentryPhase: telemetry.reentry_phase,
      isPlaying,
    });

    // Detect high-energy ground or Atlantic Ocean crash to trigger detonation (+ splash) audio
    const cs = crashStateRef.current;
    const isReset =
      telemetry.run_id !== cs.runId ||
      telemetry.sim_time_s < cs.lastSimT - 0.25 ||
      telemetry.pose.agl_m > 15.0;
    if (isReset) {
      cs.runId = telemetry.run_id;
      cs.crashed = false;
    }
    const aglNow = Math.max(0, telemetry.pose.agl_m);
    const spdNow = Math.hypot(telemetry.velocity.vx, telemetry.velocity.vy, telemetry.velocity.vz);
    const tiltDeg = computeRocketTiltDeg(
      telemetry.pose.qw,
      telemetry.pose.qx,
      telemetry.pose.qy,
      telemetry.pose.qz
    );
    const landingCls = telemetry.last_landing?.classification ?? "";
    const crushMax = Math.max(0, ...(telemetry.surfaces.leg_crush_pct ?? [0]));
    const hardImpact =
      !cs.crashed &&
      isPlaying &&
      telemetry.sim_time_s > 0.4 &&
      ((aglNow <= 3.0 && cs.prevVz <= -7.0 && (aglNow <= 2.0 || telemetry.velocity.vz > cs.prevVz + 4.5)) ||
        (aglNow <= 3.0 && cs.prevSpd >= 12.0 && spdNow < cs.prevSpd * 0.65) ||
        (landingCls === "HARD_LANDING" &&
          ((telemetry.last_landing?.impact_vz_mps ?? 0) > 5.0 || crushMax >= 0.7)) ||
        landingCls === "TIP_OVER" ||
        (tiltDeg > 66 && aglNow < 8.5 && cs.prevSpd > 4.0));

    if (hardImpact) {
      cs.crashed = true;
      const isWater = isAtlanticOceanEnu(
        telemetry.pose.x,
        telemetry.pose.y,
        telemetry.ocean_deck?.target_pad
      );
      engine.triggerImpactExplosion(isWater);
    }
    cs.lastSimT = telemetry.sim_time_s;
    cs.prevAgl = aglNow;
    cs.prevVz = telemetry.velocity.vz;
    cs.prevSpd = spdNow;

    // Trigger mission callouts on fresh PHASE_TRANSITION milestones during active playback
    if (enabled && isPlaying && events && events.length > 0) {
      let latestPhaseEv: AuditEvent | null = null;
      for (let i = 0; i < events.length; i++) {
        const ev = events[i];
        if (ev.event_type === "PHASE_TRANSITION" && ev.sim_time_s <= telemetry.sim_time_s + 0.05) {
          latestPhaseEv = ev;
        }
      }
      if (latestPhaseEv) {
        const key = `${telemetry.run_id}:${latestPhaseEv.sim_time_s.toFixed(1)}:${String(latestPhaseEv.payload.phase_title ?? latestPhaseEv.message)}`;
        if (key !== lastPhaseEventKeyRef.current) {
          lastPhaseEventKeyRef.current = key;
          // Only trigger mission callout when passing near the event timestamp (not when seeking far past it)
          if (Math.abs(telemetry.sim_time_s - latestPhaseEv.sim_time_s) < 1.8) {
            const title = String(latestPhaseEv.payload.phase_title ?? latestPhaseEv.message);
            const spec = phaseToCalloutSpec(title);
            if (spec) {
              engine.triggerPhaseCallout(key, spec.kind, spec.id);
            }
          }
        }
      }
    }
  }, [enabled, telemetry, isPlaying, events]);
}
