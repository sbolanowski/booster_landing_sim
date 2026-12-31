"use client";

import { useEffect, useRef } from "react";

import { AerospaceAudioEngine } from "@/lib/audio/aerospaceAudio";
import type { AuditEvent, TelemetryFrame } from "@/lib/contracts";
import { getActiveMerlinEngines } from "@/lib/units";

function phaseToCallout(title: string): string | null {
  const u = title.toUpperCase();
  if (u.includes("LIFTOFF")) return "Liftoff";
  if (u.includes("STAGE SEP")) return "MECO, Stage Separation";
  if (u.includes("MVAC") || u.includes("SES-1")) return "MVac Ignition";
  if (u.includes("FAIRING")) return "Fairing Separation";
  if (u.includes("BOOSTBACK")) return "Boostback Burn";
  if (u.includes("ENTRY BURN")) return "Entry Burn Startup";
  if (u.includes("SECO")) return "SECO-1, Nominal 300 Kilometer Orbit";
  if (u.includes("SATELLITE")) return "Satellite Deployment Confirmed";
  if (u.includes("SOLAR")) return "Solar Arrays Deployed";
  if (u.includes("HOVERSLAM") || u.includes("LANDING BURN")) return "Landing Burn";
  if (u.includes("TOUCHDOWN")) return "Touchdown Confirmed";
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
          // Only trigger callout when passing near the event timestamp (not when seeking far past it)
          if (Math.abs(telemetry.sim_time_s - latestPhaseEv.sim_time_s) < 1.8) {
            const title = String(latestPhaseEv.payload.phase_title ?? latestPhaseEv.message);
            const spoken = phaseToCallout(title);
            if (spoken) {
              engine.triggerPhaseCallout(key, spoken);
            }
          }
        }
      }
    }
  }, [enabled, telemetry, isPlaying, events]);
}
