/**
 * Shared aerospace unit formatting helpers with automatic m -> km and m/s -> km/s
 * scaling and consistent precision so tabular-nums UI readouts never jitter or overflow.
 */

export interface FormattedMeasure {
  value: string;
  unit: string;
  text: string;
}

/**
 * Format speed in `m/s` below 1,000 m/s and automatically promote to `km/s` at >= 1,000 m/s.
 */
export function formatSpeedParts(mps: number, signed = false): FormattedMeasure {
  const safe = Number.isFinite(mps) ? mps : 0;
  const absVal = Math.abs(safe);
  const signPrefix = signed ? (safe >= 0 ? "+" : "-") : safe < 0 ? "-" : "";

  if (absVal >= 1000) {
    const val = (absVal / 1000).toFixed(2);
    return { value: `${signPrefix}${val}`, unit: "km/s", text: `${signPrefix}${val} km/s` };
  }
  const val = absVal.toFixed(1);
  return { value: `${signPrefix}${val}`, unit: "m/s", text: `${signPrefix}${val} m/s` };
}

/**
 * Format distance/altitude in `m` below 1,000 m and automatically promote to `km` at >= 1,000 m.
 */
export function formatDistanceParts(meters: number, signed = false): FormattedMeasure {
  const safe = Number.isFinite(meters) ? meters : 0;
  const absVal = Math.abs(safe);
  const signPrefix = signed ? (safe >= 0 ? "+" : "-") : safe < 0 ? "-" : "";

  if (absVal >= 100_000) {
    const val = (absVal / 1000).toFixed(1);
    return { value: `${signPrefix}${val}`, unit: "km", text: `${signPrefix}${val} km` };
  }
  if (absVal >= 1000) {
    const val = (absVal / 1000).toFixed(2);
    return { value: `${signPrefix}${val}`, unit: "km", text: `${signPrefix}${val} km` };
  }
  const val = absVal.toFixed(1);
  return { value: `${signPrefix}${val}`, unit: "m", text: `${signPrefix}${val} m` };
}

/** Compact SpaceX broadcast dial formatter for speed (`M/S` -> `KM/S`). */
export function formatSpeedDial(mps: number): { value: string; unit: "M/S" | "KM/S" } {
  const absVal = Math.abs(Number.isFinite(mps) ? mps : 0);
  if (absVal >= 1000) {
    return { value: (absVal / 1000).toFixed(2), unit: "KM/S" };
  }
  if (absVal >= 100) {
    return { value: absVal.toFixed(0), unit: "M/S" };
  }
  return { value: absVal.toFixed(1), unit: "M/S" };
}

/** Compact SpaceX broadcast dial formatter for altitude (`M` -> `KM`). */
export function formatAltitudeDial(meters: number): { value: string; unit: "M" | "KM" } {
  const safe = Math.max(0, Number.isFinite(meters) ? meters : 0);
  if (safe >= 10_000) {
    return { value: (safe / 1000).toFixed(1), unit: "KM" };
  }
  if (safe >= 1000) {
    return { value: (safe / 1000).toFixed(2), unit: "KM" };
  }
  if (safe >= 100) {
    return { value: safe.toFixed(0), unit: "M" };
  }
  return { value: safe.toFixed(1), unit: "M" };
}

/** Format Mission Elapsed Time in seconds as SpaceX broadcast `HH:MM:SS`. */
export function formatMissionClock(seconds: number): string {
  const totalSec = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface MerlinOctawebBurnState {
  activeCount: 0 | 1 | 3 | 9;
  centerLit: boolean;
  /** 8 perimeter Merlin 1D engines ordered every 45° starting at +X (0°). */
  outerLit: readonly [
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
    boolean,
  ];
  /** Normalized per-engine thrust fraction in `[0, 1.15]` for realistic individual plume scaling. */
  perEngineThrottle: number;
}

/**
 * Determine which of the 9 Falcon 9 Octaweb Merlin 1D engines are currently firing:
 * - 0 engines: MECO / cutoff
 * - 1 engine:  Single-engine Hoverslam / landing burn (<= 950 kN) — center Merlin only
 * - 3 engines: Boostback & Supersonic Entry Burn (950–4,200 kN) — center + 2 opposing outer bells
 * - 9 engines: Full orbital liftoff (> 4,200 kN) — all 9 Merlin 1D engines
 */
export function getActiveMerlinEngines(
  thrustKn: number,
  throttle: number,
  armed: boolean,
  engineConfig?: number,
  engineOutIndex?: number | null
): MerlinOctawebBurnState {
  const firing = armed && throttle > 0.015 && thrustKn > 10;
  if (!firing) {
    return {
      activeCount: 0,
      centerLit: false,
      outerLit: [false, false, false, false, false, false, false, false],
      perEngineThrottle: 0,
    };
  }
  const resolvedCfg: 1 | 3 | 9 =
    engineConfig === 9 || thrustKn > 4200
      ? 9
      : engineConfig === 3 || thrustKn > 950
        ? 3
        : 1;

  let centerLit = true;
  const outer: [boolean, boolean, boolean, boolean, boolean, boolean, boolean, boolean] =
    resolvedCfg === 9
      ? [true, true, true, true, true, true, true, true]
      : resolvedCfg === 3
        ? [true, false, false, false, true, false, false, false]
        : [false, false, false, false, false, false, false, false];

  if (engineOutIndex !== undefined && engineOutIndex !== null) {
    if (engineOutIndex === 0) {
      centerLit = false;
    } else if (engineOutIndex >= 1 && engineOutIndex <= 8) {
      outer[engineOutIndex - 1] = false;
    }
  }

  const litCount = (centerLit ? 1 : 0) + outer.filter(Boolean).length;
  const denom = Math.max(1, litCount) * 850;
  return {
    activeCount: resolvedCfg,
    centerLit,
    outerLit: outer,
    perEngineThrottle: Math.max(0.18, Math.min(1.15, Math.max(throttle, thrustKn / denom))),
  };
}
