"use client";

import { useEffect, useRef } from "react";

import { AerospaceAudioEngine } from "@/lib/audio/aerospaceAudio";
import type { AuditEvent, TelemetryFrame } from "@/lib/contracts";
import { getActiveMerlinEngines } from "@/lib/units";

function phaseToToneKind(title: string): "milestone" | "orbit" | "touchdown" | null {
  const u = title.toUpperCase();
  if (u.includes("TOUCHDOWN")) return "touchdown";
  if (u.includes("SECO") || u.includes("SATELLITE") || u.includes("SOLAR") || u.includes("FAIRING")) {
    return "orbit";
  }
  if (
    u.includes("LIFTOFF") ||
    u.includes("STAGE SEP") ||
    u.includes("MVAC") ||
    u.includes("SES-1") ||
    u.includes("BOOSTBACK") ||
    u.includes("ENTRY BURN") ||
    u.includes("HOVERSLAM") ||
    u.includes("LANDING BURN")
  ) {
    return "milestone";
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
          // Only trigger mission tone when passing near the event timestamp (not when seeking far past it)
          if (Math.abs(telemetry.sim_time_s - latestPhaseEv.sim_time_s) < 1.8) {
            const title = String(latestPhaseEv.payload.phase_title ?? latestPhaseEv.message);
            const toneKind = phaseToToneKind(title);
            if (toneKind) {
              engine.triggerPhaseCallout(key, toneKind);
            }
          }
        }
      }
    }
  }, [enabled, telemetry, isPlaying, events]);
}
