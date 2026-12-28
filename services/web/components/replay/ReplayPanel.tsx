"use client";

import { REPLAY_SPEED_OPTIONS } from "@/lib/constants";
import type { AuditEvent, EpisodeSummary } from "@/lib/contracts";

interface ReplayPanelProps {
  episodes: EpisodeSummary[];
  selectedRunId: string | null;
  totalFrames: number;
  currentIndex: number;
  isPlaying: boolean;
  speedMultiplier: number;
  events: AuditEvent[];
  loading: boolean;
  onRefresh: () => void;
  onSelectEpisode: (runId: string) => void;
  onTogglePlay: () => void;
  onSeek: (index: number) => void;
  onChangeSpeed: (speed: number) => void;
}

/** Flight Data Recorder episode selector, transport scrubber, and JSONL event inspector. */
export function ReplayPanel({
  episodes,
  selectedRunId,
  totalFrames,
  currentIndex,
  isPlaying,
  speedMultiplier,
  events,
  loading,
  onRefresh,
  onSelectEpisode,
  onTogglePlay,
  onSeek,
  onChangeSpeed,
}: ReplayPanelProps) {
  return (
    <section className="flex h-full flex-col rounded-xl border border-sapphire/45 bg-cockpit-panel p-3">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-mono text-xs font-bold uppercase tracking-wider text-neon">
          Flight Data Recorder Replay &amp; Audit
        </h2>
        <button
          type="button"
          onClick={onRefresh}
          className="rounded border border-sapphire/50 bg-black px-2 py-1 font-mono text-[11px] text-neon-bright hover:border-neon hover:bg-sapphire/25 hover:text-white"
        >
          Refresh
        </button>
      </div>

      {episodes.length === 0 ? (
        <p className="rounded-lg border border-dashed border-sapphire/45 p-4 text-center font-mono text-xs text-slate-300/70">
          No recorded booster episodes found in <code>artifacts/episodes/</code>. Record a flight
          in Live mode or run the Phase 0 smoke script.
        </p>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
            {episodes.map((ep) => {
              const selected = ep.run_id === selectedRunId;
              return (
                <button
                  key={ep.run_id}
                  type="button"
                  onClick={() => onSelectEpisode(ep.run_id)}
                  className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-2 text-left transition ${
                    selected
                      ? "border-neon bg-sapphire/25 text-white shadow-[0_0_10px_rgba(31,81,255,0.25)]"
                      : "border-sapphire/35 bg-black text-slate-200/80 hover:border-neon/65"
                  }`}
                >
                  <div>
                    <div className="font-mono text-xs font-bold text-neon-bright">{ep.run_id}</div>
                    <div className="text-[10px] text-slate-400">
                      seed={ep.seed} • {ep.duration_s.toFixed(1)}s • maxZ=
                      {ep.max_altitude_m.toFixed(1)}m • prop={ep.propellant_remaining_kg.toFixed(0)}kg
                    </div>
                  </div>
                  <div className="text-right font-mono text-[10px]">
                    <div className="text-neon-bright">LZ-1 Lock: {ep.vision_frames_with_lock}f</div>
                    {ep.landing_classification && (
                      <div className="text-slate-200">{ep.landing_classification}</div>
                    )}
                    {ep.fts_triggered && <div className="text-red-400">FTS</div>}
                  </div>
                </button>
              );
            })}
          </div>

          {selectedRunId && (
            <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-sapphire/35 bg-black p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={loading || totalFrames === 0}
                  onClick={onTogglePlay}
                  className="rounded border border-neon bg-neon px-3 py-1 font-mono text-xs font-bold text-white shadow-[0_0_10px_rgba(31,81,255,0.4)] hover:bg-sapphire disabled:opacity-35"
                >
                  {isPlaying ? "❚❚ Pause" : "▶ Play"}
                </button>
                <div className="flex items-center gap-1">
                  {REPLAY_SPEED_OPTIONS.map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => onChangeSpeed(spd)}
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                        speedMultiplier === spd
                          ? "border-neon bg-neon font-bold text-white"
                          : "border-sapphire/45 bg-cockpit-panel text-slate-300"
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[11px] text-slate-300/80">
                  Frame {totalFrames > 0 ? currentIndex + 1 : 0} / {totalFrames}
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={Math.max(0, totalFrames - 1)}
                value={currentIndex}
                disabled={totalFrames === 0}
                onChange={(e) => onSeek(Number(e.target.value))}
                className="mt-2 w-full accent-neon"
              />

              <div className="mt-2.5 flex min-h-0 flex-1 flex-col">
                <div className="mb-1 font-mono text-[10px] font-bold uppercase tracking-wide text-neon/80">
                  Flight Events ({events.length})
                </div>
                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto font-mono text-[10px]">
                  {events.map((ev, idx) => (
                    <div
                      key={`${ev.event_type}-${idx}`}
                      className="rounded border border-sapphire/30 bg-cockpit-panel px-2 py-1 text-slate-200"
                    >
                      <span className="text-slate-400">[{ev.sim_time_s.toFixed(2)}s]</span>{" "}
                      <span className="font-bold text-neon-bright">{ev.event_type}</span> —{" "}
                      {ev.message}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
