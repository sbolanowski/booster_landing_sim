"use client";

import { BoosterViewport3D } from "@/components/arena/BoosterViewport3D";
import { ReplayPanel } from "@/components/replay/ReplayPanel";
import { SpaceXBroadcastOverlay } from "@/components/replay/SpaceXBroadcastOverlay";
import type { PublicConfig } from "@/lib/contracts";
import type { ReplayPlayerState } from "@/lib/hooks/useReplayPlayer";

interface ReplayViewProps {
  config: PublicConfig | null;
  replay: ReplayPlayerState;
}

/**
 * Full-screen Replay & Flight Plans layout pairing the mission selector & phases
 * inspector with a full-height 3D Falcon Twin and SpaceX live webcast bottom overlay.
 */
export function ReplayView({ config, replay }: ReplayViewProps) {
  const selectedEp = replay.episodes.find((ep) => ep.run_id === replay.selectedRunId);
  const currentSimTimeS = replay.currentFrame?.sim_time_s ?? 0;
  const totalDurationS = selectedEp?.duration_s ?? 0;

  return (
    <div className="grid h-full min-h-0 grid-cols-12 gap-2.5">
      <div className="col-span-12 min-h-0 overflow-hidden lg:col-span-4">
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
          onRefresh={() => void replay.refreshEpisodes()}
          onSelectEpisode={replay.selectEpisode}
          onTogglePlay={replay.togglePlay}
          onRestart={replay.restart}
          onSeek={replay.seek}
          onSeekToTime={replay.seekToTime}
          onChangeSpeed={replay.setSpeedMultiplier}
        />
      </div>
      <div className="col-span-12 min-h-0 lg:col-span-8">
        <BoosterViewport3D
          telemetry={replay.currentFrame}
          config={config}
          trail={replay.trailSlice}
          plannedTrajectory={replay.frames}
          history={replay.historyWindow}
          showCameraPipControls
          defaultCameraMode="follow"
          hideBottomLegend
          bottomOverlay={
            <SpaceXBroadcastOverlay
              telemetry={replay.currentFrame}
              episode={selectedEp}
              events={replay.events}
              currentSimTimeS={currentSimTimeS}
              totalDurationS={totalDurationS}
            />
          }
        />
      </div>
    </div>
  );
}
