"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

import { fetchReplayDetail, fetchReplayList } from "@/lib/apiClient";
import { REPLAY_TICK_BASE_HZ, TELEMETRY_HISTORY_MAX_POINTS } from "@/lib/constants";
import {
  replayRowToTelemetryFrame,
  type AuditEvent,
  type EpisodeDetail,
  type EpisodeSummary,
  type TelemetryFrame,
} from "@/lib/contracts";

export interface ReplayPlayerState {
  episodes: EpisodeSummary[];
  selectedRunId: string | null;
  frames: TelemetryFrame[];
  currentIndex: number;
  currentFrame: TelemetryFrame | null;
  historyWindow: TelemetryFrame[];
  trailSlice: TelemetryFrame[];
  events: AuditEvent[];
  isPlaying: boolean;
  speedMultiplier: number;
  loading: boolean;
  refreshEpisodes: () => Promise<void>;
  selectEpisode: (runId: string) => void;
  togglePlay: () => void;
  restart: () => void;
  seek: (index: number) => void;
  seekToTime: (simTimeS: number) => void;
  setSpeedMultiplier: (speed: number) => void;
}

const FLIGHT_PLAN_ORDER: Record<string, number> = {
  demo_rtls_2_5km_east: 0,
  demo_rtls_10km_high_alt: 1,
  demo_f9_reentry_75km: 2,
};

/** Sort canonical demo flight plans in ascending altitude order ahead of recorded episodes. */
function sortEpisodesForMissionSelector(list: EpisodeSummary[]): EpisodeSummary[] {
  return [...list].sort((a, b) => {
    const rankA = FLIGHT_PLAN_ORDER[a.run_id] ?? 100;
    const rankB = FLIGHT_PLAN_ORDER[b.run_id] ?? 100;
    if (rankA !== rankB) return rankA - rankB;
    return b.created_at_utc.localeCompare(a.created_at_utc);
  });
}

/** Manages recorded episode listing, Parquet telemetry loading, and deterministic playback. */
export function useReplayPlayer(active: boolean): ReplayPlayerState {
  const [episodes, setEpisodes] = useState<EpisodeSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EpisodeDetail | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState(1);
  const [loading, setLoading] = useState(false);

  const refreshEpisodes = useCallback(async () => {
    try {
      const list = sortEpisodesForMissionSelector(await fetchReplayList());
      setEpisodes(list);
      setSelectedRunId((prev) => {
        if (prev !== null && list.some((ep) => ep.run_id === prev)) return prev;
        return list.length > 0 ? list[0].run_id : null;
      });
    } catch {
      // Gateway may still be starting
    }
  }, []);

  useEffect(() => {
    void refreshEpisodes();
  }, [refreshEpisodes]);

  useEffect(() => {
    if (!active || !selectedRunId) return;
    let mounted = true;
    setLoading(true);
    setIsPlaying(false);
    void fetchReplayDetail(selectedRunId)
      .then((res) => {
        if (!mounted) return;
        setDetail(res);
        setCurrentIndex(0);
      })
      .catch(() => undefined)
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [active, selectedRunId]);

  const frames = useMemo<TelemetryFrame[]>(() => {
    if (!detail) return [];
    return detail.telemetry.map((row) => replayRowToTelemetryFrame(detail.summary.run_id, row));
  }, [detail]);

  useEffect(() => {
    if (!isPlaying || frames.length === 0) return;
    // Use adaptive stride for high-speed 4x/8x playback so setInterval stays crisp at ~30-60 Hz
    const targetHz = REPLAY_TICK_BASE_HZ * speedMultiplier;
    const step = targetHz > 50 ? Math.max(1, Math.round(targetHz / 40)) : 1;
    const intervalMs = Math.max(16, Math.round((1000 * step) / targetHz));
    const timer = window.setInterval(() => {
      setCurrentIndex((idx) => {
        if (idx + step >= frames.length) {
          setIsPlaying(false);
          return frames.length - 1;
        }
        return idx + step;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, speedMultiplier, frames.length]);

  const currentFrame = frames[currentIndex] ?? null;

  const historyWindow = useMemo(() => {
    const start = Math.max(0, currentIndex - TELEMETRY_HISTORY_MAX_POINTS + 1);
    return frames.slice(start, currentIndex + 1);
  }, [frames, currentIndex]);

  const trailSlice = useMemo(() => frames.slice(0, currentIndex + 1), [frames, currentIndex]);

  const seekToTime = useCallback(
    (simTimeS: number) => {
      if (frames.length === 0) return;
      let bestIdx = 0;
      for (let i = 0; i < frames.length; i++) {
        if (frames[i].sim_time_s >= simTimeS) {
          bestIdx = i;
          break;
        }
        bestIdx = i;
      }
      setCurrentIndex(bestIdx);
    },
    [frames]
  );

  const restart = useCallback(() => {
    setIsPlaying(false);
    setCurrentIndex(0);
  }, []);

  return {
    episodes,
    selectedRunId,
    frames,
    currentIndex,
    currentFrame,
    historyWindow,
    trailSlice,
    events: detail?.events ?? [],
    isPlaying,
    speedMultiplier,
    loading,
    refreshEpisodes,
    selectEpisode: setSelectedRunId,
    togglePlay: () => setIsPlaying((p) => !p),
    restart,
    seek: (idx: number) => {
      setIsPlaying(false);
      setCurrentIndex(idx);
    },
    seekToTime,
    setSpeedMultiplier,
  };
}
