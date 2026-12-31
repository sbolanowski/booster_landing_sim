"use client";

import type { TwoBodyOrbitPrediction } from "@/lib/avionics";

interface OrbitalElementsCardProps {
  orbit: TwoBodyOrbitPrediction;
  currentAltM: number;
  label?: string;
}

function formatOrbitalKm(altM: number): string {
  if (!Number.isFinite(altM)) return "ESC";
  const km = altM / 1000;
  if (Math.abs(km) >= 1000) return `${km.toFixed(0)} km`;
  return `${km.toFixed(1)} km`;
}

function formatPeriod(periodS: number | null): string {
  if (periodS === null || !Number.isFinite(periodS) || periodS <= 0) return "--";
  const totalSec = Math.round(periodS);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  if (mins >= 120) {
    const hrs = Math.floor(mins / 60);
    const remM = mins % 60;
    return `${hrs}h ${String(remM).padStart(2, "0")}m`;
  }
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

/**
 * Translucent KSP / SpaceX live Keplerian Orbital Elements card displayed automatically
 * whenever the tracked stage climbs above the 100 km Kármán line.
 */
export function OrbitalElementsCard({
  orbit,
  currentAltM,
  label = "ORBITAL ELEMENTS",
}: OrbitalElementsCardProps) {
  const isLocked = orbit.isClosedOrbit;
  const peSuborbital = orbit.periapsisAltM < 1_000;

  return (
    <div className="pointer-events-none w-[228px] rounded-lg border border-sky-400/45 bg-black/75 px-2.5 py-2 font-mono backdrop-blur-sm shadow-[0_0_20px_rgba(14,165,233,0.18)]">
      <div className="mb-1.5 flex items-center justify-between border-b border-sky-400/25 pb-1">
        <span className="text-[9px] font-extrabold uppercase tracking-[0.14em] text-sky-300">
          {label}
        </span>
        <span
          className={`rounded px-1.5 py-0.5 text-[8px] font-extrabold uppercase tracking-wider ${
            isLocked
              ? "border border-emerald-400/60 bg-emerald-500/20 text-emerald-300"
              : "border border-amber-400/55 bg-amber-500/15 text-amber-300"
          }`}
        >
          {isLocked ? "LEO ORBIT" : "SUBORBITAL"}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-x-2.5 gap-y-1 text-[10px] tabular-nums">
        <div className="flex items-center justify-between">
          <span className="text-[8.5px] font-bold text-amber-300">Ap</span>
          <span className="font-bold text-white">{formatOrbitalKm(orbit.apoapsisAltM)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[8.5px] font-bold text-emerald-300">Pe</span>
          <span className={`font-bold ${peSuborbital ? "text-slate-400" : "text-emerald-200"}`}>
            {peSuborbital ? "SUB" : formatOrbitalKm(orbit.periapsisAltM)}
          </span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-[8.5px] text-slate-400">ECC e</span>
          <span className="font-bold text-sky-200">{orbit.eccentricity.toFixed(4)}</span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[8.5px] text-slate-400">INC i</span>
          <span className="font-bold text-sky-200">{orbit.inclinationDeg.toFixed(1)}°</span>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-[8.5px] text-slate-400">PER T</span>
          <span className="font-bold text-white">
            {isLocked ? formatPeriod(orbit.orbitalPeriodS) : "--"}
          </span>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-[8.5px] text-slate-400">ALT</span>
          <span className="font-bold text-sky-300">{formatOrbitalKm(currentAltM)}</span>
        </div>
      </div>
    </div>
  );
}
