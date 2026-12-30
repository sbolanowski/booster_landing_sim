"use client";

import { useEffect, useState } from "react";

import { BoosterViewport3D, type MissionStreamMode } from "@/components/arena/BoosterViewport3D";
import { FULL_LAUNCH_RTLS_RUN_ID } from "@/components/arena/launchPadGeometry";
import { ReplayPanel } from "@/components/replay/ReplayPanel";
import { SpaceXBroadcastOverlay } from "@/components/replay/SpaceXBroadcastOverlay";
import type { PublicConfig } from "@/lib/contracts";
import type { ReplayPlayerState } from "@/lib/hooks/useReplayPlayer";

interface ReplayViewProps {
  config: PublicConfig | null;
  replay: ReplayPlayerState;
  targetFps?: 30 | 60;
}

/**
 * Full-screen Replay & Flight Plans layout pairing an animated collapsible left mission
 * panel with a full-height 3D Falcon Twin and SpaceX live webcast bottom overlay.
 */
export function ReplayView({ config, replay, targetFps = 60 }: ReplayViewProps) {
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [activeStream, setActiveStream] = useState<MissionStreamMode>("stage1");

  const hasUpperStage =
    replay.selectedRunId === FULL_LAUNCH_RTLS_RUN_ID ||
    Boolean(replay.currentFrame?.upper_stage?.present);

  useEffect(() => {
    if (!hasUpperStage && activeStream !== "stage1") {
      setActiveStream("stage1");
    }
  }, [hasUpperStage, activeStream]);

  const effectiveStream: MissionStreamMode = hasUpperStage ? activeStream : "stage1";
  const selectedEp = replay.episodes.find((ep) => ep.run_id === replay.selectedRunId);
  const currentSimTimeS = replay.currentFrame?.sim_time_s ?? 0;
  const totalDurationS = selectedEp?.duration_s ?? 0;

  return (
    <div className="flex h-full min-h-0 overflow-hidden">
      {/* Animated Collapsible Left Flight Plans & Replay Panel */}
      <div
        aria-hidden={panelCollapsed}
        className={`min-h-0 shrink-0 overflow-hidden transition-[width,min-width,max-width,opacity,transform,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          panelCollapsed
            ? "pointer-events-none mr-0 w-0 min-w-0 max-w-0 -translate-x-5 opacity-0"
            : "mr-2.5 w-full min-w-[330px] max-w-[490px] translate-x-0 opacity-100 lg:w-[33.333%]"
        }`}
      >
        <div className="h-full min-h-0 w-full min-w-[330px]">
          <ReplayPanel
            episodes={replay.episodes}
            selectedRunId={replay.selectedRunId}
            totalFrames={replay.frames.length}
            currentIndex={replay.currentIndex}
            currentSimTimeS={currentSimTimeS}
            totalDurationS={totalDurationS}
            isPlaying={replay.isPlaying}
            speedMultiplier={replay.speedMultiplier}
            events={replay.events}
            loading={replay.loading}
            activeStream={effectiveStream}
            onSelectStream={hasUpperStage ? setActiveStream : undefined}
            onRefresh={() => void replay.refreshEpisodes()}
            onSelectEpisode={replay.selectEpisode}
            onTogglePlay={replay.togglePlay}
            onRestart={replay.restart}
            onSeek={replay.seek}
            onSeekToTime={replay.seekToTime}
            onChangeSpeed={replay.setSpeedMultiplier}
          />
        </div>
      </div>

      {/* Full-Width Expandable 3D Simulation Viewport */}
      <div className="min-h-0 min-w-0 flex-1">
        <BoosterViewport3D
          telemetry={replay.currentFrame}
          config={config}
          trail={replay.frames}
          trailLength={replay.frames.length > 0 ? replay.currentIndex + 1 : 0}
          plannedTrajectory={replay.frames}
          history={replay.historyWindow}
          showCameraPipControls
          defaultCameraMode="follow"
          activeStream={effectiveStream}
          onSelectStream={hasUpperStage ? setActiveStream : undefined}
          targetFps={targetFps}
          hideBottomLegend
          className="h-full"
          leftHeaderControl={
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPanelCollapsed((v) => !v)}
                title={
                  panelCollapsed
                    ? "Show Flight Plans & Replay Panel"
                    : "Hide Flight Plans Panel for full-width simulation view"
                }
                aria-expanded={!panelCollapsed}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded border px-2 py-0.5 font-mono text-[10px] font-bold tracking-wider transition-all duration-200 ${
                  panelCollapsed
                    ? "border-neon bg-neon/25 text-white shadow-[0_0_10px_rgba(31,81,255,0.45)] hover:bg-neon"
                    : "border-sapphire/55 bg-black/80 text-neon-bright hover:border-neon hover:bg-sapphire/25 hover:text-white"
                }`}
              >
                <svg
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className={`h-3 w-3 transition-transform duration-300 ease-out ${
                    panelCollapsed ? "rotate-180" : "rotate-0"
                  }`}
                >
                  <path d="M10.5 3.5L6 8l4.5 4.5" />
                </svg>
                <span>{panelCollapsed ? "Show Panel" : "Hide Panel"}</span>
              </button>

              {panelCollapsed && (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={replay.togglePlay}
                    title={replay.isPlaying ? "Pause simulation" : "Play simulation"}
                    className="rounded border border-neon/75 bg-neon px-2 py-0.5 font-mono text-[10px] font-bold text-white shadow-[0_0_8px_rgba(31,81,255,0.4)] transition hover:bg-sapphire"
                  >
                    {replay.isPlaying ? "❚❚ Pause" : "▶ Play"}
                  </button>
                  <button
                    type="button"
                    onClick={replay.restart}
                    title="Restart simulation from T+00:00"
                    className="rounded border border-amber-400/55 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200 transition hover:border-amber-300 hover:bg-amber-500/30"
                  >
                    ↺
                  </button>
                </div>
              )}
            </div>
          }
          bottomOverlay={
            <SpaceXBroadcastOverlay
              telemetry={replay.currentFrame}
              episode={selectedEp}
              events={replay.events}
              currentSimTimeS={currentSimTimeS}
              totalDurationS={totalDurationS}
              activeStream={effectiveStream}
              onSelectStream={hasUpperStage ? setActiveStream : undefined}
            />
          }
        />
      </div>
    </div>
  );
}
