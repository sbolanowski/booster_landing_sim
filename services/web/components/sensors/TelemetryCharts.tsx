"use client";

import { memo, useEffect, useRef } from "react";

import { computeRocketElevationDeg, computeRocketTiltDeg } from "@/lib/avionics";
import { THEME_COLORS } from "@/lib/constants";
import type { TelemetryFrame } from "@/lib/contracts";

interface SeriesSpec {
  label: string;
  color: string;
  values: number[];
}

interface ThresholdLineSpec {
  value: number;
  label: string;
  color: string;
}

interface ChartBadgeSpec {
  text: string;
  tone: "danger" | "ok";
}

interface MiniChartProps {
  title: string;
  unit: string;
  series: SeriesSpec[];
  minSpan?: number;
  minFloor?: number;
  thresholdLine?: ThresholdLineSpec;
  badge?: ChartBadgeSpec;
}

const CHART_WIDTH = 300;
const CHART_HEIGHT = 100;
const PLOT_LEFT = 2;
const PLOT_RIGHT = 298;
const PLOT_TOP = 4;
const PLOT_BOTTOM = 96;
const GPS_L1_CUTOFF_GHZ = 1.57542;

const AXIS_X_RED = "#f87171";
const AXIS_Y_GREEN = "#4ade80";
const AXIS_Z_BLUE = "#38bdf8";

const SparklineChart = memo(function SparklineChart({
  title,
  unit,
  series,
  minSpan = 1.0,
  minFloor,
  thresholdLine,
  badge,
}: MiniChartProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let si = 0; si < series.length; si++) {
    const vals = series[si].values;
    for (let i = 0; i < vals.length; i++) {
      const v = vals[i];
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }
  }
  if (thresholdLine) {
    if (thresholdLine.value < minVal) minVal = thresholdLine.value;
    if (thresholdLine.value > maxVal) maxVal = thresholdLine.value;
  }
  if (!Number.isFinite(minVal) || !Number.isFinite(maxVal)) {
    minVal = minFloor ?? -1;
    maxVal = (minFloor ?? -1) + minSpan;
  }
  if (minFloor !== undefined) {
    minVal = Math.min(minVal, minFloor);
    if (maxVal - minVal < minSpan) {
      maxVal = minVal + minSpan;
    }
  } else if (maxVal - minVal < minSpan) {
    const mid = (maxVal + minVal) / 2;
    minVal = mid - minSpan / 2;
    maxVal = mid + minSpan / 2;
  }
  const midVal = (maxVal + minVal) / 2;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(CHART_WIDTH * dpr);
    const targetH = Math.round(CHART_HEIGHT * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, CHART_WIDTH, CHART_HEIGHT);

    const plotW = PLOT_RIGHT - PLOT_LEFT;
    const plotH = PLOT_BOTTOM - PLOT_TOP;

    // Vertical left axis
    ctx.strokeStyle = THEME_COLORS.sapphireBorder;
    ctx.lineWidth = 1;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(PLOT_LEFT, PLOT_TOP);
    ctx.lineTo(PLOT_LEFT, PLOT_BOTTOM);
    ctx.stroke();

    // Horizontal dashed grid ticks
    ctx.strokeStyle = THEME_COLORS.sapphireGrid;
    ctx.setLineDash([3, 3]);
    const tickYs = [PLOT_TOP, PLOT_TOP + plotH / 2, PLOT_BOTTOM];
    for (let t = 0; t < tickYs.length; t++) {
      ctx.beginPath();
      ctx.moveTo(PLOT_LEFT, tickYs[t]);
      ctx.lineTo(PLOT_RIGHT, tickYs[t]);
      ctx.stroke();
    }

    const spanY = Math.max(1e-6, maxVal - minVal);

    // Optional physical threshold line (e.g. GPS L1 1.575 GHz plasma blackout cutoff)
    if (thresholdLine) {
      const ty = PLOT_BOTTOM - ((thresholdLine.value - minVal) / spanY) * plotH;
      if (ty >= PLOT_TOP - 2 && ty <= PLOT_BOTTOM + 2) {
        ctx.strokeStyle = thresholdLine.color;
        ctx.lineWidth = 1.25;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        ctx.moveTo(PLOT_LEFT, ty);
        ctx.lineTo(PLOT_RIGHT, ty);
        ctx.stroke();

        ctx.setLineDash([]);
        ctx.fillStyle = thresholdLine.color;
        ctx.font = "bold 9px monospace";
        const labelY = ty > PLOT_TOP + 13 ? ty - 3 : ty + 10;
        ctx.fillText(thresholdLine.label, PLOT_LEFT + 6, labelY);
      }
    }

    // Crisp 2D canvas polylines (zero SVG DOM attribute churn)
    ctx.setLineDash([]);
    ctx.lineWidth = 1.8;
    ctx.lineJoin = "round";
    for (let si = 0; si < series.length; si++) {
      const s = series[si];
      const vals = s.values;
      if (vals.length < 2) continue;
      const denomX = Math.max(1, vals.length - 1);
      ctx.strokeStyle = s.color;
      ctx.beginPath();
      for (let i = 0; i < vals.length; i++) {
        const x = PLOT_LEFT + (i / denomX) * plotW;
        const y = PLOT_BOTTOM - ((vals[i] - minVal) / spanY) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    ctx.restore();
  }, [series, minVal, maxVal, thresholdLine]);

  const yTicks = [maxVal, midVal, minVal];

  return (
    <div className="flex min-h-0 flex-col justify-between rounded-lg border border-sapphire/40 bg-black p-2">
      <div className="flex items-center justify-between gap-1 text-[10px]">
        <span className="truncate font-bold text-neon">{title}</span>
        {badge ? (
          <span
            className={`shrink-0 rounded px-1.5 py-0.5 text-[8px] font-bold tracking-wider ${
              badge.tone === "danger"
                ? "animate-pulse bg-red-600 text-white"
                : "bg-emerald-950/80 text-emerald-300"
            }`}
          >
            {badge.text}
          </span>
        ) : (
          <span className="shrink-0 text-[9px] font-bold text-slate-400">({unit})</span>
        )}
      </div>

      <div className="my-1 flex min-h-0 flex-1 items-stretch gap-1">
        <div className="flex w-8 shrink-0 flex-col justify-between py-0.5 text-right text-[7.5px] font-semibold leading-none tabular-nums text-slate-300/80">
          {yTicks.map((val, idx) => (
            <span key={idx}>{val.toFixed(1)}</span>
          ))}
        </div>

        <canvas ref={canvasRef} className="min-h-0 min-w-0 flex-1" />
      </div>

      <div className="flex flex-wrap gap-2 text-[9px]">
        {series.map((s) => {
          const latest = s.values.length > 0 ? s.values[s.values.length - 1] : 0;
          return (
            <span key={s.label} className="flex items-center gap-1" style={{ color: s.color }}>
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: s.color }}
              />
              {s.label}: {latest.toFixed(2)} {unit}
            </span>
          );
        })}
      </div>
    </div>
  );
});

interface TelemetryChartsProps {
  history: TelemetryFrame[];
}

/** 5-channel live Falcon booster telemetry charts including Plasma Freq [GHz] vs GPS L1 Cutoff. */
export const TelemetryCharts = memo(function TelemetryCharts({ history }: TelemetryChartsProps) {
  const n = history.length;
  const hVelRaw = new Array<number>(n);
  const vVelRaw = new Array<number>(n);
  const totVelRaw = new Array<number>(n);
  const aglRaw = new Array<number>(n);
  const radRaw = new Array<number>(n);
  const thrustRaw = new Array<number>(n);
  const dragRaw = new Array<number>(n);
  const elvRaw = new Array<number>(n);
  const tiltRaw = new Array<number>(n);
  const dynQRaw = new Array<number>(n);
  const plasmaFreqRaw = new Array<number>(n);

  let maxAbsVel = 0;
  let maxAlt = 0;
  let latestBlackout = false;
  for (let i = 0; i < n; i++) {
    const f = history[i];
    const vx = f.velocity.vx;
    const vy = f.velocity.vy;
    const vz = f.velocity.vz;
    const hv = Math.hypot(vx, vy);
    const tv = Math.hypot(vx, vy, vz);
    hVelRaw[i] = hv;
    vVelRaw[i] = vz;
    totVelRaw[i] = tv;
    if (tv > maxAbsVel) maxAbsVel = tv;
    if (Math.abs(vz) > maxAbsVel) maxAbsVel = Math.abs(vz);

    const agl = f.pose.agl_m;
    const rad = f.radar_altimeter.distance_m;
    aglRaw[i] = agl;
    radRaw[i] = rad;
    if (agl > maxAlt) maxAlt = agl;
    if (rad > maxAlt) maxAlt = rad;

    thrustRaw[i] = f.propulsion.thrust_kn;
    dragRaw[i] = f.aerothermal.aero_drag_kn;
    elvRaw[i] = computeRocketElevationDeg(f.pose.qw, f.pose.qx, f.pose.qy, f.pose.qz);
    tiltRaw[i] = computeRocketTiltDeg(f.pose.qw, f.pose.qx, f.pose.qy, f.pose.qz);
    dynQRaw[i] = f.aerothermal.dynamic_pressure_kpa;
    const fp = f.aerothermal.plasma_frequency_ghz ?? f.aerothermal.plasma_index * 3.5;
    plasmaFreqRaw[i] = fp;
    if (i === n - 1) {
      latestBlackout = f.aerothermal.plasma_blackout || fp >= GPS_L1_CUTOFF_GHZ;
    }
  }

  const useKmPerSec = maxAbsVel >= 1000;
  if (useKmPerSec) {
    for (let i = 0; i < n; i++) {
      hVelRaw[i] *= 0.001;
      vVelRaw[i] *= 0.001;
      totVelRaw[i] *= 0.001;
    }
  }
  const useKmAlt = maxAlt >= 1000;
  if (useKmAlt) {
    for (let i = 0; i < n; i++) {
      aglRaw[i] *= 0.001;
      radRaw[i] *= 0.001;
    }
  }

  return (
    <section className="flex h-full min-h-0 flex-col rounded-xl border border-sapphire/45 bg-cockpit-panel p-2.5 tabular-nums">
      <div className="mb-1.5 flex items-center justify-between">
        <h2 className="text-[10px] font-bold uppercase tracking-widest text-neon">
          Live Booster Flight Data Recorder Telemetry
        </h2>
        <span className="text-[10px] text-slate-400">{n} samples</span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 lg:grid-cols-5">
        <SparklineChart
          title="Velocity Profile"
          unit={useKmPerSec ? "km/s" : "m/s"}
          minSpan={useKmPerSec ? 0.1 : 8.0}
          series={[
            { label: "H-VEL", color: THEME_COLORS.neonBlueBright, values: hVelRaw },
            { label: "V-VEL", color: "#facc15", values: vVelRaw },
            { label: "TOT", color: AXIS_Y_GREEN, values: totVelRaw },
          ]}
        />
        <SparklineChart
          title="AGL & Radar Alt"
          unit={useKmAlt ? "km" : "m"}
          minSpan={useKmAlt ? 0.1 : 5.0}
          series={[
            { label: "AGL", color: THEME_COLORS.neonBlueBright, values: aglRaw },
            { label: "RAD", color: "#fde047", values: radRaw },
          ]}
        />
        <SparklineChart
          title="Thrust & Aero Drag"
          unit="kN"
          minSpan={100}
          series={[
            { label: "T", color: THEME_COLORS.neonBlue, values: thrustRaw },
            { label: "D", color: "#fb923c", values: dragRaw },
          ]}
        />
        <SparklineChart
          title="Attitude & Dyn-Q"
          unit="deg/kPa"
          minSpan={15}
          series={[
            { label: "ELV", color: AXIS_Z_BLUE, values: elvRaw },
            { label: "TILT", color: AXIS_X_RED, values: tiltRaw },
            { label: "q", color: "#f97316", values: dynQRaw },
          ]}
        />
        <SparklineChart
          title="Plasma Freq vs GPS"
          unit="GHz"
          minFloor={0}
          minSpan={2.4}
          thresholdLine={{
            value: GPS_L1_CUTOFF_GHZ,
            label: "GPS L1 1.58 GHz",
            color: "#ef4444",
          }}
          badge={
            latestBlackout
              ? { text: "RF BLACKOUT", tone: "danger" }
              : { text: "GPS LOCK", tone: "ok" }
          }
          series={[{ label: "f_p", color: "#f43f5e", values: plasmaFreqRaw }]}
        />
      </div>
    </section>
  );
});
