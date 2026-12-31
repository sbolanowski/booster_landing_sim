"use client";

import { memo, useEffect, useRef } from "react";

import { THEME_COLORS } from "@/lib/constants";
import type { TelemetryFrame } from "@/lib/contracts";
import { formatSpeedParts } from "@/lib/units";

interface TranslucentTelemetryOverlayProps {
  history: TelemetryFrame[];
  telemetry: TelemetryFrame | null;
  hasBottomBroadcastOverlay?: boolean;
  /** When true, renders as a normal flex child inside a parent HUD stack (prevents any absolute overlap). */
  inline?: boolean;
}

interface MiniOverlayChartProps {
  title: string;
  primaryLabel: string;
  primaryValue: string;
  primaryColor: string;
  primarySeries: number[];
  secondaryLabel?: string;
  secondaryValue?: string;
  secondaryColor?: string;
  secondarySeries?: number[];
  minSpan?: number;
}

const MINI_W = 220;
const MINI_H = 44;

function drawSeries(
  ctx: CanvasRenderingContext2D,
  values: number[],
  minVal: number,
  maxVal: number,
  color: string,
  lineWidth: number,
  alpha: number
) {
  if (values.length < 2) return;
  const denomX = Math.max(1, values.length - 1);
  const spanY = Math.max(1e-6, maxVal - minVal);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineJoin = "round";
  ctx.beginPath();
  for (let i = 0; i < values.length; i++) {
    const x = (i / denomX) * MINI_W;
    const y = MINI_H - 3 - ((values[i] - minVal) / spanY) * (MINI_H - 6);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

const MiniOverlayChart = memo(function MiniOverlayChart({
  title,
  primaryLabel,
  primaryValue,
  primaryColor,
  primarySeries,
  secondaryLabel,
  secondaryValue,
  secondaryColor = "#facc15",
  secondarySeries,
  minSpan = 1.0,
}: MiniOverlayChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  let pMin = Infinity;
  let pMax = -Infinity;
  for (let i = 0; i < primarySeries.length; i++) {
    const v = primarySeries[i];
    if (v < pMin) pMin = v;
    if (v > pMax) pMax = v;
  }
  if (!Number.isFinite(pMin)) {
    pMin = 0;
    pMax = minSpan;
  } else if (pMax - pMin < minSpan) {
    pMax = pMin + minSpan;
  }

  let sMin = 0;
  let sMax = 1;
  if (secondarySeries && secondarySeries.length > 0) {
    sMin = Infinity;
    sMax = -Infinity;
    for (let i = 0; i < secondarySeries.length; i++) {
      const v = secondarySeries[i];
      if (v < sMin) sMin = v;
      if (v > sMax) sMax = v;
    }
    if (sMax - sMin < 1.0) sMax = sMin + 1.0;
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(MINI_W * dpr);
    const targetH = Math.round(MINI_H * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, MINI_W, MINI_H);

    ctx.strokeStyle = "rgba(59,130,246,0.16)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(0, 22);
    ctx.lineTo(MINI_W, 22);
    ctx.stroke();

    ctx.strokeStyle = "rgba(59,130,246,0.22)";
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(0, 42);
    ctx.lineTo(MINI_W, 42);
    ctx.stroke();

    if (secondarySeries && secondarySeries.length >= 2) {
      drawSeries(ctx, secondarySeries, sMin, sMax, secondaryColor, 1.4, 0.88);
    }
    if (primarySeries.length >= 2) {
      drawSeries(ctx, primarySeries, pMin, pMax, primaryColor, 1.8, 1.0);
    }
    ctx.restore();
  }, [primarySeries, secondarySeries, pMin, pMax, sMin, sMax, primaryColor, secondaryColor]);

  return (
    <div className="rounded-lg border border-sapphire/40 bg-[#040916]/65 px-2.5 py-1.5 backdrop-blur-sm">
      <div className="flex items-center justify-between gap-1 font-mono text-[8.5px] font-bold uppercase tracking-wider">
        <span className="text-slate-300/90">{title}</span>
        <span className="tabular-nums text-white" style={{ color: primaryColor }}>
          {primaryLabel} {primaryValue}
        </span>
      </div>
      <canvas ref={canvasRef} className="my-1 block h-[42px] w-full" />
      {secondaryLabel && secondaryValue && (
        <div className="flex items-center justify-between font-mono text-[8px] tabular-nums">
          <span className="text-slate-400">
            MIN {pMin.toFixed(1)} • MAX {pMax.toFixed(1)}
          </span>
          <span className="font-bold" style={{ color: secondaryColor }}>
            {secondaryLabel} {secondaryValue}
          </span>
        </div>
      )}
    </div>
  );
});

/**
 * Translucent left-side flight telemetry charts overlay for the 3D Booster Twin viewport.
 * Displays live G-Force & Max-Q, TPS Heatshield Temp & Heat Flux, Speed & Mach, and
 * Merlin Thrust & Propellant with translucent glass opacity so the 3D scene stays visible.
 */
export const TranslucentTelemetryOverlay = memo(function TranslucentTelemetryOverlay({
  history,
  telemetry,
  hasBottomBroadcastOverlay = false,
  inline = false,
}: TranslucentTelemetryOverlayProps) {
  const frames = history.length > 0 ? history : telemetry ? [telemetry] : [];
  const latest = telemetry ?? frames[frames.length - 1] ?? null;

  const n = frames.length;
  const gSeries = new Array<number>(n);
  const qSeries = new Array<number>(n);
  const tempSeries = new Array<number>(n);
  const heatSeries = new Array<number>(n);
  const speedSeries = new Array<number>(n);
  const machSeries = new Array<number>(n);
  const thrustSeries = new Array<number>(n);
  const propSeries = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const f = frames[i];
    gSeries[i] = f.aerothermal.g_load_axial;
    qSeries[i] = f.aerothermal.dynamic_pressure_kpa;
    tempSeries[i] = f.aerothermal.tps_temp_k;
    heatSeries[i] = f.aerothermal.heat_flux_kwpm2;
    speedSeries[i] = Math.hypot(f.velocity.vx, f.velocity.vy, f.velocity.vz);
    machSeries[i] = f.aerothermal.mach;
    thrustSeries[i] = f.propulsion.thrust_kn;
    propSeries[i] = f.propulsion.propellant_pct;
  }

  const curG = latest?.aerothermal.g_load_axial ?? 1.0;
  const curQ = latest?.aerothermal.dynamic_pressure_kpa ?? 0;
  const curTempK = latest?.aerothermal.tps_temp_k ?? 293;
  const curHeat = latest?.aerothermal.heat_flux_kwpm2 ?? 0;
  const curSpd = latest
    ? Math.hypot(latest.velocity.vx, latest.velocity.vy, latest.velocity.vz)
    : 0;
  const curSpdFmt = formatSpeedParts(curSpd);
  const curMach = latest?.aerothermal.mach ?? 0;
  const curThrust = latest?.propulsion.thrust_kn ?? 0;
  const curPropPct = latest?.propulsion.propellant_pct ?? 100;

  return (
    <aside
      className={
        inline
          ? "pointer-events-none flex min-h-0 w-[256px] shrink-0 flex-col gap-1.5 overflow-hidden select-none"
          : `pointer-events-none absolute left-3 top-10 z-20 flex w-[256px] flex-col gap-1.5 overflow-hidden select-none ${
              hasBottomBroadcastOverlay ? "bottom-[124px]" : "bottom-16"
            }`
      }
    >
      <div className="flex items-center justify-between whitespace-nowrap rounded-md border border-sapphire/45 bg-[#040916]/70 px-2.5 py-1 font-mono text-[8.5px] font-bold uppercase tracking-widest text-neon-bright backdrop-blur-sm">
        <span>Flight Telemetry Charts</span>
        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-neon-bright shadow-[0_0_6px_rgba(77,115,255,0.9)]" />
      </div>

      <MiniOverlayChart
        title="G-Force & Max-Q"
        primaryLabel="G"
        primaryValue={`${curG.toFixed(2)}g`}
        primaryColor="#60a5fa"
        primarySeries={gSeries}
        secondaryLabel="Q"
        secondaryValue={`${curQ.toFixed(1)} kPa`}
        secondaryColor="#facc15"
        secondarySeries={qSeries}
        minSpan={2.0}
      />

      <MiniOverlayChart
        title="TPS Temp & Heat Flux"
        primaryLabel="TPS"
        primaryValue={`${curTempK.toFixed(0)} K`}
        primaryColor="#fb923c"
        primarySeries={tempSeries}
        secondaryLabel="q̇"
        secondaryValue={`${curHeat.toFixed(1)} kW/m²`}
        secondaryColor="#f87171"
        secondarySeries={heatSeries}
        minSpan={60}
      />

      <MiniOverlayChart
        title="Velocity & Mach"
        primaryLabel="|V|"
        primaryValue={curSpdFmt.text}
        primaryColor={THEME_COLORS.neonBlueBright}
        primarySeries={speedSeries}
        secondaryLabel="M"
        secondaryValue={curMach.toFixed(2)}
        secondaryColor="#34d399"
        secondarySeries={machSeries}
        minSpan={25}
      />

      <MiniOverlayChart
        title="Merlin Thrust & Fuel"
        primaryLabel="T"
        primaryValue={`${curThrust.toFixed(0)} kN`}
        primaryColor="#38bdf8"
        primarySeries={thrustSeries}
        secondaryLabel="LOX"
        secondaryValue={`${curPropPct.toFixed(0)}%`}
        secondaryColor="#a78bfa"
        secondarySeries={propSeries}
        minSpan={150}
      />
    </aside>
  );
});
