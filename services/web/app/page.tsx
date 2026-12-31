"use client";

import { useEffect, useState } from "react";

import { BoosterViewport3D } from "@/components/arena/BoosterViewport3D";
import { MissionBuilderModal } from "@/components/builder/MissionBuilderModal";
import { CompactFlightDeck } from "@/components/controls/CompactFlightDeck";
import { SpaceXReentryHud } from "@/components/hud/SpaceXReentryHud";
import { TopAvionicsBar, type CockpitScreen } from "@/components/layout/TopAvionicsBar";
import { PrimaryFlightDisplay } from "@/components/pfd/PrimaryFlightDisplay";
import { ReplayView } from "@/components/replay/ReplayView";
import { SensorsSuiteView } from "@/components/sensors/SensorsSuiteView";
import { setSasMode } from "@/lib/apiClient";
import type { SasMode } from "@/lib/contracts";
import { useAerospaceAudio } from "@/lib/hooks/useAerospaceAudio";
import { useBoosterControl } from "@/lib/hooks/useBoosterControl";
import { useLiveStreams } from "@/lib/hooks/useLiveStreams";
import { useReplayPlayer } from "@/lib/hooks/useReplayPlayer";

/**
 * Zero-scroll BoosterLanding-Sim Mission Control orchestrator composing live telemetry,
 * Flight Data Recorder replay, low-latency WebSocket TVC/leg control, SpaceX Reentry HUD,
 * and the 3D Falcon 9 Block 5 Booster Digital Twin.
 */
export default function CockpitPage() {
  const [screen, setScreen] = useState<CockpitScreen>("arena");
  const [showBellyPip, setShowBellyPip] = useState(true);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [targetFps, setTargetFps] = useState<30 | 60>(60);
  const [audioEnabled, setAudioEnabled] = useState(false);

  const isReplayScreen = screen === "replay";
  const live = useLiveStreams(!isReplayScreen);
  const replay = useReplayPlayer(isReplayScreen);

  const propulsionArmed = live.liveTelemetry?.safety.propulsion_armed ?? false;
  const legsDeployed = (live.liveTelemetry?.surfaces.legs_state ?? "LOCKED") !== "STOWED";
  const gridFinsDeployed = (live.liveTelemetry?.surfaces.grid_fins_state ?? "DEPLOYED") !== "STOWED";
  const overrideEnabled = live.liveTelemetry?.safety.attitude_override ?? false;
  const controlEnabled = !live.isReplayOnly && !isReplayScreen && propulsionArmed;
  const control = useBoosterControl(
    live.config,
    controlEnabled,
    legsDeployed,
    gridFinsDeployed,
    overrideEnabled
  );

  useEffect(() => {
    if (live.isReplayOnly) {
      setScreen("replay");
    }
  }, [live.isReplayOnly]);

  useEffect(() => {
    const onSwitchKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) return;
      if (event.key === "1" && !live.isReplayOnly) setScreen("flight");
      else if (event.key === "2" && !live.isReplayOnly) setScreen("arena");
      else if (event.key === "3" && !live.isReplayOnly) setScreen("sensors");
      else if (event.key === "4") {
        setScreen("replay");
        void replay.refreshEpisodes();
      }
    };
    window.addEventListener("keydown", onSwitchKey);
    return () => window.removeEventListener("keydown", onSwitchKey);
  }, [live.isReplayOnly, replay]);

  const activeTelemetry = isReplayScreen ? replay.currentFrame : live.liveTelemetry;
  const expectedMarkers = live.config?.landing_pad.all_marker_ids ?? [0, 1, 2, 3, 4, 5, 6, 7];

  useAerospaceAudio(
    audioEnabled,
    activeTelemetry,
    isReplayScreen ? replay.isPlaying : !live.isReplayOnly,
    isReplayScreen ? replay.events : undefined
  );

  const handleSelectScreen = (next: CockpitScreen) => {
    setScreen(next);
    if (next === "replay") {
      void replay.refreshEpisodes();
    }
  };

  const handleSelectSasMode =
    !live.isReplayOnly && !isReplayScreen
      ? (mode: SasMode) => {
          void setSasMode(mode).catch(() => undefined);
        }
      : undefined;

  return (
    <div className="flex h-screen w-screen flex-col gap-2.5 overflow-hidden bg-black p-2.5 text-neon">
      <TopAvionicsBar
        config={live.config}
        screen={screen}
        onSelectScreen={handleSelectScreen}
        isReplayOnly={live.isReplayOnly}
        activeTelemetry={activeTelemetry}
        liveTelemetry={live.liveTelemetry}
        cmdWsConnected={control.wsConnected}
        cmdLatencyMs={control.latencyMs}
        telemWsConnected={live.telemWsConnected}
        telemetryEncoding={live.telemetryEncoding}
        camWsConnected={live.camWsConnected}
        onOpenMissionBuilder={() => setBuilderOpen(true)}
        targetFps={targetFps}
        onToggleTargetFps={() => setTargetFps((fps) => (fps === 60 ? 30 : 60))}
        audioEnabled={audioEnabled}
        onToggleAudio={() => setAudioEnabled((v) => !v)}
      />

      <main className="min-h-0 flex-1 overflow-hidden">
        {screen === "flight" && (
          <div className="grid h-full min-h-0 grid-cols-12 gap-2.5">
            <div className="col-span-12 min-h-0 lg:col-span-8">
              <SpaceXReentryHud
                cameras={live.cameras}
                telemetry={activeTelemetry}
                expectedMarkerIds={expectedMarkers}
                padCenter={live.config?.landing_pad.center_m}
                padToleranceM={live.config?.landing_pad.landing_tolerance_radius_m}
                latencyMs={control.latencyMs}
                wsCommandConnected={control.wsConnected}
                showBellyPip={showBellyPip}
                onTogglePip={() => setShowBellyPip((v) => !v)}
              />
            </div>

            <div className="col-span-12 flex min-h-0 flex-col gap-2 overflow-hidden lg:col-span-4">
              <PrimaryFlightDisplay
                telemetry={activeTelemetry}
                liveTelemetryRef={!isReplayScreen ? live.liveTelemetryRef : undefined}
                targetFps={targetFps}
                padCenter={live.config?.landing_pad.center_m}
                padToleranceM={live.config?.landing_pad.landing_tolerance_radius_m}
                throttleSetpointPct={control.effectiveThrottlePct}
                onSelectThrottlePct={controlEnabled ? control.setThrottlePct : undefined}
                onToggleOverride={
                  !live.isReplayOnly && !isReplayScreen
                    ? () => void control.toggleAttitudeOverride(overrideEnabled)
                    : undefined
                }
                onSelectSasMode={handleSelectSasMode}
              />
              <CompactFlightDeck
                config={live.config}
                telemetry={activeTelemetry}
                control={control}
                disabled={live.isReplayOnly || isReplayScreen}
                onEpisodeSaved={() => void replay.refreshEpisodes()}
              />
            </div>
          </div>
        )}

        {screen === "arena" && (
          <div className="grid h-full min-h-0 grid-cols-12 gap-2.5">
            <div className="col-span-12 min-h-0 lg:col-span-8">
              <BoosterViewport3D
                telemetry={activeTelemetry}
                liveTelemetryRef={live.liveTelemetryRef}
                config={live.config}
                trail={live.liveHistory}
                history={live.liveHistory}
                cameras={live.cameras}
                expectedMarkerIds={expectedMarkers}
                showCameraPipControls={!live.isReplayOnly}
                targetFps={targetFps}
              />
            </div>

            <div className="col-span-12 flex min-h-0 flex-col gap-2 overflow-hidden lg:col-span-4">
              <PrimaryFlightDisplay
                telemetry={activeTelemetry}
                liveTelemetryRef={!isReplayScreen ? live.liveTelemetryRef : undefined}
                targetFps={targetFps}
                padCenter={live.config?.landing_pad.center_m}
                padToleranceM={live.config?.landing_pad.landing_tolerance_radius_m}
                throttleSetpointPct={control.effectiveThrottlePct}
                onSelectThrottlePct={controlEnabled ? control.setThrottlePct : undefined}
                onToggleOverride={
                  !live.isReplayOnly && !isReplayScreen
                    ? () => void control.toggleAttitudeOverride(overrideEnabled)
                    : undefined
                }
                onSelectSasMode={handleSelectSasMode}
              />
              <CompactFlightDeck
                config={live.config}
                telemetry={activeTelemetry}
                control={control}
                disabled={live.isReplayOnly || isReplayScreen}
                onEpisodeSaved={() => void replay.refreshEpisodes()}
              />
            </div>
          </div>
        )}

        {screen === "sensors" && (
          <SensorsSuiteView
            cameras={live.cameras}
            telemetry={activeTelemetry}
            history={live.liveHistory}
            expectedMarkerIds={expectedMarkers}
            isReplayOnly={live.isReplayOnly}
          />
        )}

        {screen === "replay" && (
          <ReplayView config={live.config} replay={replay} targetFps={targetFps} />
        )}
      </main>

      <MissionBuilderModal
        open={builderOpen}
        isReplayOnly={live.isReplayOnly}
        onClose={() => setBuilderOpen(false)}
        onLaunchedLive={() => setScreen("arena")}
        onSimulatedReplay={(summary) => {
          setScreen("replay");
          void replay.refreshEpisodes().then(() => {
            replay.selectEpisode(summary.run_id);
          });
        }}
      />
    </div>
  );
}
