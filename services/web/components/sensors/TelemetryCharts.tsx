"use client";

import { computeRocketElevationDeg, computeRocketTiltDeg } from "@/lib/avionics";
import { THEME_COLORS } from "@/lib/constants";
import type { TelemetryFrame } from "@/lib/contracts";

interface SeriesSpec {
  label: string;
  color: string;
  values: number[];
}

interface MiniChartProps {
  title: string;
  unit: string;
  series: SeriesSpec[];
  minSpan?: number;
}

const CHART_WIDTH = 300;
const CHART_HEIGHT = 100;
const PLOT_LEFT = 2;
const PLOT_RIGHT = 298;
const PLOT_TOP = 4;
const PLOT_BOTTOM = 96;

const AXIS_X_RED = "#f87171";
const AXIS_Y_GREEN = "#4ade80";
const AXIS_Z_BLUE = "#38bdf8";

function SparklineChart({ title, unit, series, minSpan = 1.0 }: MiniChartProps) {
  const allValues = series.flatMap((s) => s.values);
  let minVal = allValues.length > 0 ? Math.min(...allValues) : -1;
  let maxVal = allValues.length > 0 ? Math.max(...allValues) : 1;
  if (maxVal - minVal < minSpan) {
    const mid = (maxVal + minVal) / 2;
    minVal = mid - minSpan / 2;
    maxVal = mid + minSpan / 2;
  }
  const midVal = (maxVal + minVal) / 2;
  const plotW = PLOT_RIGHT - PLOT_LEFT;
  const plotH = PLOT_BOTTOM - PLOT_TOP;

  const toPoints = (values: number[]): string => {
    if (values.length < 2) return "";
    const denomX = Math.max(1, values.length - 1);
    const spanY = Math.max(1e-6, maxVal - minVal);
    return values
      .map((val, idx) => {
        const x = PLOT_LEFT + (idx / denomX) * plotW;
        const normY = (val - minVal) / spanY;
        const y = PLOT_BOTTOM - normY * plotH;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  };

  const yTicks = [
    { value: maxVal, y: PLOT_TOP },
    { value: midVal, y: PLOT_TOP + plotH / 2 },
    { value: minVal, y: PLOT_BOTTOM },
  ];

  return (
    <div className="flex min-h-0 flex-col justify-between rounded-lg border border-sapphire/40 bg-black p-2">
      <div className="flex items-center justify-between text-[10.5px]">
        <span className="font-bold text-neon">{title}</span>
        <span className="text-[9.5px] font-bold text-slate-400">({unit})</span>
      </div>

      <div className="my-1 flex min-h-0 flex-1 items-stretch gap-1">
        <div className="flex w-8 shrink-0 flex-col justify-between py-0.5 text-right text-[7.5px] font-semibold leading-none tabular-nums text-slate-300/80">
          {yTicks.map((tick, idx) => (
            <span key={idx}>{tick.value.toFixed(1)}</span>
          ))}
        </div>

        <svg
          viewBox={`0 0 ${CHART_WIDTH} ${CHART_HEIGHT}`}
          className="min-h-0 min-w-0 flex-1"
          preserveAspectRatio="none"
        >
          <line
            x1={PLOT_LEFT}
            y1={PLOT_TOP}
            x2={PLOT_LEFT}
            y2={PLOT_BOTTOM}
            stroke={THEME_COLORS.sapphireBorder}
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
          {yTicks.map((tick, idx) => (
            <line
              key={idx}
              x1={PLOT_LEFT}
              y1={tick.y}
              x2={PLOT_RIGHT}
              y2={tick.y}
              stroke={THEME_COLORS.sapphireGrid}
              strokeDasharray="3 3"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          ))}
          {series.map((s) => (
            <polyline
              key={s.label}
              fill="none"
              stroke={s.color}
              strokeWidth={1.8}
              vectorEffect="non-scaling-stroke"
              points={toPoints(s.values)}
            />
          ))}
        </svg>
      </div>

      <div className="flex flex-wrap gap-2.5 text-[9.5px]">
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
}

interface TelemetryChartsProps {
  history: TelemetryFrame[];
}

/** 4-channel live Falcon booster telemetry charts (H/V Velocity, AGL/Radar, Thrust/Drag, Elevation/Tilt). */
export function TelemetryCharts({ history }: TelemetryChartsProps) {
  const hVelRaw = history.map((f) => Math.hypot(f.velocity.vx, f.velocity.vy));
  const vVelRaw = history.map((f) => f.velocity.vz);
  const totVelRaw = history.map((f) => Math.hypot(f.velocity.vx, f.velocity.vy, f.velocity.vz));
  const maxAbsVel = Math.max(0, ...totVelRaw.map(Math.abs), ...vVelRaw.map(Math.abs));
  const useKmPerSec = maxAbsVel >= 1000;
  const velDiv = useKmPerSec ? 1000 : 1;

  const aglRaw = history.map((f) => f.pose.agl_m);
  const radRaw = history.map((f) => f.radar_altimeter.distance_m);
  const maxAlt = Math.max(0, ...aglRaw, ...radRaw);
  const useKmAlt = maxAlt >= 1000;
  const altDiv = useKmAlt ? 1000 : 1;

  return (
    <section className="flex h-full min-h-0 flex-col rounded-xl border border-sapphire/45 bg-cockpit-panel p-2.5 tabular-nums">
      <div className="mb-1.5 flex items-center justify-between">
        <h2 className="text-[10px] font-bold uppercase tracking-widest text-neon">
          Live Booster Flight Data Recorder Telemetry
        </h2>
        <span className="text-[10px] text-slate-400">{history.length} samples</span>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-2 lg:grid-cols-4">
        <SparklineChart
          title="Velocity Profile (H-VEL / V-VEL)"
          unit={useKmPerSec ? "km/s" : "m/s"}
          minSpan={useKmPerSec ? 0.1 : 8.0}
          series={[
            {
              label: "H-VEL",
              color: THEME_COLORS.neonBlueBright,
              values: hVelRaw.map((v) => v / velDiv),
            },
            {
              label: "V-VEL",
              color: "#facc15",
              values: vVelRaw.map((v) => v / velDiv),
            },
            {
              label: "TOT",
              color: AXIS_Y_GREEN,
              values: totVelRaw.map((v) => v / velDiv),
            },
          ]}
        />
        <SparklineChart
          title="AGL & Radar Altimeter"
          unit={useKmAlt ? "km" : "m"}
          minSpan={useKmAlt ? 0.1 : 5.0}
          series={[
            { label: "AGL", color: THEME_COLORS.neonBlueBright, values: aglRaw.map((v) => v / altDiv) },
            {
              label: "RAD",
              color: "#fde047",
              values: radRaw.map((v) => v / altDiv),
            },
          ]}
        />
        <SparklineChart
          title="Merlin Thrust & Aero Drag"
          unit="kN"
          minSpan={100}
          series={[
            {
              label: "T",
              color: THEME_COLORS.neonBlue,
              values: history.map((f) => f.propulsion.thrust_kn),
            },
            {
              label: "D",
              color: "#fb923c",
              values: history.map((f) => f.aerothermal.aero_drag_kn),
            },
          ]}
        />
        <SparklineChart
          title="Elevation, Tilt & Dyn-Q"
          unit="deg/kPa"
          minSpan={15}
          series={[
            {
              label: "ELV",
              color: AXIS_Z_BLUE,
              values: history.map((f) =>
                computeRocketElevationDeg(f.pose.qw, f.pose.qx, f.pose.qy, f.pose.qz)
              ),
            },
            {
              label: "TILT",
              color: AXIS_X_RED,
              values: history.map((f) =>
                computeRocketTiltDeg(f.pose.qw, f.pose.qx, f.pose.qy, f.pose.qz)
              ),
            },
            {
              label: "q",
              color: "#f97316",
              values: history.map((f) => f.aerothermal.dynamic_pressure_kpa),
            },
          ]}
        />
      </div>
    </section>
  );
}
