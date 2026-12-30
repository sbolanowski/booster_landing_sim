"use client";

import { useMemo, useState } from "react";

import type { MissionStreamMode } from "@/components/arena/BoosterViewport3D";
import { FlightPlanDiagram } from "@/components/replay/FlightPlanDiagram";
import { REPLAY_SPEED_OPTIONS } from "@/lib/constants";
import type { AuditEvent, EpisodeSummary } from "@/lib/contracts";

interface ReplayPanelProps {
  episodes: EpisodeSummary[];
  selectedRunId: string | null;
  totalFrames: number;
  currentIndex: number;
  currentSimTimeS: number;
  totalDurationS: number;
  isPlaying: boolean;
  speedMultiplier: number;
  events: AuditEvent[];
  loading: boolean;
  activeStream?: MissionStreamMode;
  onSelectStream?: (stream: MissionStreamMode) => void;
  onRefresh: () => void;
  onSelectEpisode: (runId: string) => void;
  onTogglePlay: () => void;
  onRestart: () => void;
  onSeek: (index: number) => void;
  onSeekToTime: (simTimeS: number) => void;
  onChangeSpeed: (speed: number) => void;
}

interface FlightPlanMeta {
  code: string;
  title: string;
  badge: string;
  subtitle: string;
  accentClass: string;
  previewPhases: ReadonlyArray<string>;
}

const FLIGHT_PLAN_CATALOG: Readonly<Record<string, FlightPlanMeta>> = {
  demo_rtls_2_5km_east: {
    code: "01",
    title: "RTLS Ascent & Return — 2.5 km East",
    badge: "2.5 KM RTLS",
    subtitle: "Eastward gravity turn to 2.5 km AGL, OVR boostback burn & LZ-1 soft landing.",
    accentClass: "border-neon/70 bg-sapphire/25 text-neon-bright",
    previewPhases: [
      "1. Liftoff & Tower Clear",
      "2. Eastward Gravity Turn (2.5 km)",
      "3. MECO & Ballistic Coast",
      "4. OVR RTLS Boostback Burn",
      "5. Aerodynamic Grid-Fin Glide",
      "6. Hoverslam Burn & 4-Leg Deploy",
      "7. Touchdown & MECO on LZ-1",
    ],
  },
  demo_rtls_10km_high_alt: {
    code: "02",
    title: "High-Altitude Supersonic RTLS — 10 km",
    badge: "10 KM • MACH 1.1",
    subtitle: "Supersonic Eastward climb to 10 km AGL, high-Q transonic glide & LZ-1 landing.",
    accentClass: "border-sky-400/70 bg-sky-500/20 text-sky-300",
    previewPhases: [
      "1. Liftoff & Tower Clear",
      "2. Supersonic Eastward Ascent (10 km)",
      "3. MECO & High-Alt Coast",
      "4. OVR RTLS Boostback Burn",
      "5. High-Q Transonic Grid-Fin Glide",
      "6. Hoverslam Burn & 4-Leg Deploy",
      "7. Touchdown & MECO on LZ-1",
    ],
  },
  demo_f9_reentry_75km: {
    code: "03",
    title: "Falcon 9 Reentry RTLS — 75 km · 8,000 km/h",
    badge: "75 KM • MACH 7.5",
    subtitle:
      "Post-Stage Sep at 75 km / 8,000 km/h, OVR 180° RCS flip, 3-engine boostback, plasma entry burn & LZ-1 return.",
    accentClass: "border-amber-400/75 bg-amber-500/20 text-amber-300",
    previewPhases: [
      "1. Stage Sep (75 km • 8,000 km/h) & OVR Flip",
      "2. 3-Engine RTLS Boostback Burn",
      "3. Exoatmospheric Coast & Grid-Fin Deploy",
      "4. Supersonic Entry Burn & Plasma Sheath",
      "5. Grid-Fin Aerodynamic Glide (Max-Q)",
      "6. SAS Restore, Hoverslam & 4-Leg Deploy",
      "7. Touchdown & MECO on LZ-1",
    ],
  },
  demo_f9_asds_ocean_70km: {
    code: "04",
    title: "Autonomous Ocean Platform — ASDS-01",
    badge: "ASDS-01 • OCEAN",
    subtitle:
      "Downrange Atlantic trajectory (no boostback), 79 km apogee, grid-fin deploy, 3-engine entry burn & sea-pad landing 120 km offshore.",
    accentClass: "border-cyan-400/75 bg-cyan-500/20 text-cyan-200",
    previewPhases: [
      "1. Stage Sep (68 km • Ocean ASDS) & Flip",
      "2. Exoatmospheric Coast & Grid-Fin Deploy",
      "3. 3-Engine Entry Burn & Plasma Sheath",
      "4. Grid-Fin Aerodynamic Glide (Max-Q)",
      "5. ASDS-01 Hoverslam & 4-Leg Deploy",
      "6. Touchdown on ASDS-01 Sea Platform",
    ],
  },
  demo_f9_full_launch_rtls: {
    code: "05",
    title: "Full Orbital Launch & 300 km Sat Deploy",
    badge: "LC-39A • 300 KM LEO",
    subtitle:
      "573 t LC-39A liftoff, 70 km Stage Sep, dual-stream Stage 1 LZ-1 RTLS & Stage 2 300 km orbit (MVac + split fairing + satellite & solar array deploy).",
    accentClass: "border-fuchsia-400/80 bg-fuchsia-500/20 text-fuchsia-200",
    previewPhases: [
      "1. 9-Merlin Liftoff & LC-39A Tower Clear",
      "2. Supersonic Gravity Turn & Max-Q",
      "3. MECO (70 km · 8,000 km/h) & Stage Sep",
      "4. Stage 1 RTLS Boostback & LZ-1 Landing",
      "5. Stage 2 MVac Ignition & Fairing Split",
      "6. SECO-1 (300 km LEO · 7.72 km/s)",
      "7. Satellite Separation & Solar Array Unfold",
    ],
  },
};

interface ParsedPhase {
  index: number;
  title: string;
  summary: string;
  startTimeS: number;
  overrideActive: boolean;
  stage: number;
}

function formatAlt(altM: number): string {
  return altM >= 1000 ? `${(altM / 1000).toFixed(1)} km` : `${altM.toFixed(0)} m`;
}

/**
 * Flight Plan Selector, expandable Mission Phases dropdown, Restart control,
 * timeline scrubber, and Flight Data Recorder audit log inspector.
 */
export function ReplayPanel({
  episodes,
  selectedRunId,
  totalFrames,
  currentIndex,
  currentSimTimeS,
  totalDurationS,
  isPlaying,
  speedMultiplier,
  events,
  loading,
  activeStream = "stage1",
  onSelectStream,
  onRefresh,
  onSelectEpisode,
  onTogglePlay,
  onRestart,
  onSeek,
  onSeekToTime,
  onChangeSpeed,
}: ReplayPanelProps) {
  const [diagramOpen, setDiagramOpen] = useState(true);
  const [phasesOpen, setPhasesOpen] = useState(false);
  const [auditOpen, setAuditOpen] = useState(false);

  const phases = useMemo<ParsedPhase[]>(() => {
    return events
      .filter((ev) => ev.event_type === "PHASE_TRANSITION")
      .map((ev, idx) => ({
        index: Number(ev.payload.phase_index ?? idx + 1),
        title: String(ev.payload.phase_title ?? ev.message),
        summary: String(ev.payload.phase_summary ?? ""),
        startTimeS: ev.sim_time_s,
        overrideActive: Boolean(ev.payload.override_active),
        stage: Number(ev.payload.stage ?? 1),
      }));
  }, [events]);

  // Filter diagram & carousel milestones to the active stream (Stage 1 RTLS vs Stage 2 300 km LEO)
  const streamPhases = useMemo<ParsedPhase[]>(() => {
    const hasStage2Phases = phases.some((p) => p.stage === 2);
    if (!hasStage2Phases) return phases;
    return phases.filter((p) =>
      activeStream === "stage2" ? p.stage === 0 || p.stage === 2 : p.stage === 0 || p.stage === 1
    );
  }, [phases, activeStream]);

  const activePhaseIdx = useMemo(() => {
    if (streamPhases.length === 0) return -1;
    let active = 0;
    for (let i = 0; i < streamPhases.length; i++) {
      if (currentSimTimeS + 0.05 >= streamPhases[i].startTimeS) {
        active = i;
      }
    }
    return active;
  }, [streamPhases, currentSimTimeS]);

  const auditEvents = useMemo(
    () => events.filter((ev) => ev.event_type !== "PHASE_TRANSITION"),
    [events]
  );

  return (
    <section className="flex h-full flex-col rounded-xl border border-sapphire/45 bg-cockpit-panel p-2.5">
      {/* Header */}
      <div className="mb-2 flex items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-xs font-bold uppercase tracking-wider text-neon">
            Flight Plans &amp; Replay Simulator
          </h2>
          <p className="font-sans text-[10.5px] text-slate-400">
            Select mission profile, inspect phases &amp; replay 6-DoF telemetry
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="rounded border border-sapphire/50 bg-black px-2 py-1 font-mono text-[10.5px] text-neon-bright hover:border-neon hover:bg-sapphire/25 hover:text-white"
        >
          Refresh
        </button>
      </div>

      {episodes.length === 0 ? (
        <p className="rounded-lg border border-dashed border-sapphire/45 p-4 text-center font-mono text-xs text-slate-300/70">
          No flight plans or recorded episodes found in <code>artifacts/episodes/</code>.
        </p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {/* 1. Flight Plan Mission List (Description shown ONLY for the active selected mission) */}
          <div className="max-h-[38%] shrink-0 space-y-1.5 overflow-y-auto pr-0.5">
            {episodes.map((ep) => {
              const selected = ep.run_id === selectedRunId;
              const meta = FLIGHT_PLAN_CATALOG[ep.run_id];
              return (
                <button
                  key={ep.run_id}
                  type="button"
                  onClick={() => onSelectEpisode(ep.run_id)}
                  className={`flex w-full flex-col gap-1 rounded-lg border px-2.5 text-left transition ${
                    selected
                      ? "border-neon bg-sapphire/25 py-2 text-white shadow-[0_0_12px_rgba(31,81,255,0.28)]"
                      : "border-sapphire/35 bg-black py-1.5 text-slate-200/85 hover:border-neon/65"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {meta && (
                          <span className="font-mono text-[10.5px] font-bold text-neon-bright">
                            {meta.code}
                          </span>
                        )}
                        <span className="truncate font-sans text-[12px] font-semibold tracking-tight text-white">
                          {meta ? meta.title : ep.run_id}
                        </span>
                      </div>
                      {selected && meta && (
                        <p className="mt-1 font-sans text-[10.5px] leading-snug text-slate-300/90">
                          {meta.subtitle}
                        </p>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wider ${
                        meta
                          ? meta.accentClass
                          : "border-sapphire/50 bg-cockpit-panel text-slate-300"
                      }`}
                    >
                      {meta ? meta.badge : "RECORDED"}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-1 border-t border-sapphire/25 pt-1 font-mono text-[9.5px] text-slate-300">
                    <span>
                      ALT <strong className="text-white">{formatAlt(ep.max_altitude_m)}</strong> •
                      M <strong className="text-sky-300">{ep.peak_mach.toFixed(2)}</strong> •{" "}
                      {ep.duration_s.toFixed(1)}s
                    </span>
                    <span
                      className={
                        ep.landing_classification === "SOFT_LANDING" && ep.landed_on_pad
                          ? "font-bold text-emerald-400"
                          : ep.fts_triggered
                            ? "font-bold text-red-400"
                            : "text-amber-300"
                      }
                    >
                      {ep.landing_classification ?? "IN FLIGHT"}
                      {ep.landing_error_m !== null ? ` (${ep.landing_error_m.toFixed(2)}m)` : ""}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* 2. Transport Controls, Restart Button, Phases Dropdown & Audit Drawer */}
          {selectedRunId && (
            <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-sapphire/40 bg-black p-2">
              {/* Play/Pause, Restart Simulation, and Playback Speed Controls */}
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={loading || totalFrames === 0}
                    onClick={onTogglePlay}
                    className="rounded border border-neon bg-neon px-2.5 py-1 font-mono text-[11px] font-bold text-white shadow-[0_0_10px_rgba(31,81,255,0.4)] hover:bg-sapphire disabled:opacity-35"
                  >
                    {isPlaying ? "❚❚ Pause" : "▶ Play"}
                  </button>
                  <button
                    type="button"
                    disabled={loading || totalFrames === 0}
                    onClick={onRestart}
                    title="Restart simulation from T+0.0s"
                    className="rounded border border-amber-400/60 bg-amber-500/15 px-2.5 py-1 font-mono text-[11px] font-bold text-amber-200 hover:bg-amber-500/30 disabled:opacity-35"
                  >
                    ↺ Restart
                  </button>
                </div>

                <div className="flex items-center gap-0.5">
                  {REPLAY_SPEED_OPTIONS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => onChangeSpeed(spd)}
                      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                        speedMultiplier === spd
                          ? "border-neon bg-neon font-bold text-white"
                          : "border-sapphire/45 bg-cockpit-panel text-slate-300 hover:text-white"
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>

              {/* Timeline Scrubber + Mission Elapsed Time */}
              <div className="mt-1.5 flex items-center justify-between font-mono text-[10px] text-slate-300">
                <span>
                  MET <strong className="text-neon-bright">T+{currentSimTimeS.toFixed(1)}s</strong>{" "}
                  / {totalDurationS.toFixed(1)}s
                </span>
                <span className="text-slate-400">
                  Frame {totalFrames > 0 ? currentIndex + 1 : 0}/{totalFrames}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={Math.max(0, totalFrames - 1)}
                value={currentIndex}
                disabled={totalFrames === 0}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="mt-1 w-full accent-neon"
              />

              {/* Independent Collapsible Dropdowns:
                  A) SpaceX Trajectory Diagram (new separate dropdown!)
                  B) Flight Plan Phases List
                  C) Flight Audit Events */}
              <div className="mt-2 min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                {/* A. Separate Collapsible SpaceX Flight-Plan Diagram Dropdown */}
                <div className="flex flex-col overflow-hidden rounded border border-neon/45 bg-cockpit-panel/75">
                  <button
                    type="button"
                    onClick={() => setDiagramOpen((v) => !v)}
                    className="flex w-full items-center justify-between border-b border-sapphire/30 px-2 py-1.5 text-left font-mono text-[10px] font-bold uppercase tracking-wider text-neon-bright hover:bg-sapphire/20"
                  >
                    <span>
                      {diagramOpen ? "▾" : "▸"} Flight Plan Diagram
                    </span>
                    {activePhaseIdx >= 0 && streamPhases[activePhaseIdx] && (
                      <span className="rounded bg-neon/20 px-1.5 py-0.5 text-[8.5px] font-extrabold text-sky-300 ring-1 ring-neon/50">
                        {activeStream === "stage2" ? "S2 " : ""}PHASE #
                        {String(streamPhases[activePhaseIdx].index).padStart(2, "0")} ACTIVE
                      </span>
                    )}
                  </button>

                  {diagramOpen && (
                    <div className="p-1.5">
                      <FlightPlanDiagram
                        runId={selectedRunId}
                        phases={streamPhases}
                        activePhaseIdx={activePhaseIdx}
                        currentSimTimeS={currentSimTimeS}
                        totalDurationS={totalDurationS}
                        activeStream={activeStream}
                        onSelectPhaseTime={onSeekToTime}
                      />
                    </div>
                  )}
                </div>

                {/* B. Separate Expandable Flight Phases List Dropdown */}
                <div className="flex flex-col overflow-hidden rounded border border-sapphire/35 bg-cockpit-panel/70">
                  <button
                    type="button"
                    onClick={() => setPhasesOpen((v) => !v)}
                    className="flex w-full items-center justify-between border-b border-sapphire/30 px-2 py-1.5 text-left font-mono text-[10px] font-bold uppercase tracking-wider text-neon-bright hover:bg-sapphire/20"
                  >
                    <span>
                      {phasesOpen ? "▾" : "▸"} Flight Plan Phases ({phases.length})
                    </span>
                    {activePhaseIdx >= 0 && streamPhases[activePhaseIdx] && (
                      <span className="max-w-[52%] truncate text-[9px] text-sky-300">
                        #{streamPhases[activePhaseIdx].index} {streamPhases[activePhaseIdx].title}
                      </span>
                    )}
                  </button>

                  {phasesOpen && (
                    <div className="max-h-56 space-y-1 overflow-y-auto p-1.5 font-mono text-[10px]">
                      {phases.length > 0 ? (
                        phases.map((ph) => {
                          const activeStreamPhase = streamPhases[activePhaseIdx];
                          const isActive =
                            activeStreamPhase !== undefined &&
                            activeStreamPhase.index === ph.index &&
                            activeStreamPhase.startTimeS === ph.startTimeS;
                          return (
                            <button
                              key={`${ph.index}-${ph.startTimeS}`}
                              type="button"
                              onClick={() => {
                                if (onSelectStream) {
                                  if (ph.stage === 2) onSelectStream("stage2");
                                  else if (ph.stage === 1) onSelectStream("stage1");
                                }
                                onSeekToTime(ph.startTimeS);
                              }}
                              className={`flex w-full flex-col gap-0.5 rounded border px-2 py-1.5 text-left transition ${
                                isActive
                                  ? "border-neon bg-sapphire/30 text-white shadow-[0_0_8px_rgba(31,81,255,0.3)]"
                                  : "border-sapphire/25 bg-black/80 text-slate-300 hover:border-neon/60 hover:text-white"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="truncate font-bold">
                                  <span className="text-neon-bright">#{ph.index}</span> {ph.title}
                                </span>
                                <div className="flex shrink-0 items-center gap-1">
                                  {ph.stage === 2 && (
                                    <span className="rounded bg-fuchsia-500/25 px-1 py-0.2 text-[8px] font-extrabold text-fuchsia-200 ring-1 ring-fuchsia-400/60">
                                      S2
                                    </span>
                                  )}
                                  {ph.overrideActive && (
                                    <span className="rounded bg-amber-500/25 px-1 py-0.2 text-[8px] font-extrabold text-amber-300 ring-1 ring-amber-400/60">
                                      OVR
                                    </span>
                                  )}
                                  <span className="text-[9px] text-slate-400">
                                    T+{ph.startTimeS.toFixed(1)}s
                                  </span>
                                </div>
                              </div>
                              {ph.summary && (
                                <p className="text-[9px] leading-snug text-slate-400">
                                  {ph.summary}
                                </p>
                              )}
                            </button>
                          );
                        })
                      ) : (
                        <div className="p-2 text-center text-[10px] text-slate-400">
                          No structured phase markers in this recording.
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Collapsible Audit Events Drawer */}
                <div className="flex shrink-0 flex-col rounded border border-sapphire/30 bg-cockpit-panel/50">
                  <button
                    type="button"
                    onClick={() => setAuditOpen((v) => !v)}
                    className="flex w-full items-center justify-between px-2 py-1 text-left font-mono text-[9.5px] font-bold uppercase tracking-wider text-slate-300 hover:text-white"
                  >
                    <span>
                      {auditOpen ? "▾" : "▸"} Flight Audit Events ({auditEvents.length})
                    </span>
                  </button>
                  {auditOpen && (
                    <div className="max-h-28 space-y-1 overflow-y-auto border-t border-sapphire/25 p-1.5 font-mono text-[9.5px]">
                      {auditEvents.map((ev, idx) => (
                        <button
                          key={`${ev.event_type}-${idx}`}
                          type="button"
                          onClick={() => onSeekToTime(ev.sim_time_s)}
                          className="block w-full rounded border border-sapphire/25 bg-black/80 px-2 py-1 text-left text-slate-200 hover:border-neon/60"
                        >
                          <span className="text-slate-400">[{ev.sim_time_s.toFixed(1)}s]</span>{" "}
                          <span className="font-bold text-neon-bright">{ev.event_type}</span> —{" "}
                          {ev.message}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
