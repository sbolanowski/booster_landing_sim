"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { fetchReplayDetail, fetchReplayList } from "@/lib/apiClient";
import { TELEMETRY_HISTORY_MAX_POINTS } from "@/lib/constants";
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
  demo_f9_asds_ocean_70km: 3,
  demo_f9_full_launch_rtls: 4,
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

/** Manages recorded episode listing, Parquet telemetry loading, and exact real-time playback. */
export function useReplayPlayer(active: boolean): ReplayPlayerState {
  const [episodes, setEpisodes] = useState<EpisodeSummary[]>([]);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [detail, setDetail] = useState<EpisodeDetail | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMultiplier, setSpeedMultiplier] = useState(1);
  const [loading, setLoading] = useState(false);

  const playheadSimTimeRef = useRef<number>(0);
  const currentIndexRef = useRef<number>(0);
  currentIndexRef.current = currentIndex;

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
        playheadSimTimeRef.current = res.telemetry[0]?.sim_time_s ?? 0;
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

  // Exact wall-clock synchronized playback: 1x advances 1.000 s of sim_time_s per 1.000 s wall time,
  // independent of whether the Parquet episode was recorded at 10 Hz, 20 Hz, or variable dt.
  useEffect(() => {
    if (!isPlaying || frames.length < 2) return;

    const startIdx = Math.min(frames.length - 1, Math.max(0, currentIndexRef.current));
    // If already at the end when pressing Play, restart cleanly from T+0
    if (startIdx >= frames.length - 1) {
      currentIndexRef.current = 0;
      playheadSimTimeRef.current = frames[0].sim_time_s;
      setCurrentIndex(0);
    } else {
      playheadSimTimeRef.current = frames[startIdx].sim_time_s;
    }

    let lastWallMs = performance.now();
    let rafId = 0;

    const tick = (nowMs: number) => {
      const wallDtS = Math.min(0.15, Math.max(0, (nowMs - lastWallMs) / 1000));
      lastWallMs = nowMs;

      playheadSimTimeRef.current += wallDtS * speedMultiplier;
      const targetSimT = playheadSimTimeRef.current;

      let idx = currentIndexRef.current;
      while (idx + 1 < frames.length && frames[idx + 1].sim_time_s <= targetSimT) {
        idx++;
      }

      if (idx !== currentIndexRef.current) {
        currentIndexRef.current = idx;
        setCurrentIndex(idx);
      }

      if (idx >= frames.length - 1) {
        setIsPlaying(false);
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [isPlaying, speedMultiplier, frames]);

  const currentFrame = frames[currentIndex] ?? null;

  const historyWindow = useMemo(() => {
    const start = Math.max(0, currentIndex - TELEMETRY_HISTORY_MAX_POINTS + 1);
    return frames.slice(start, currentIndex + 1);
  }, [frames, currentIndex]);

  // Zero-copy replay trail: consumers receive full `frames` + `currentIndex + 1` length bound
  const trailSlice = frames;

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
      currentIndexRef.current = bestIdx;
      playheadSimTimeRef.current = frames[bestIdx].sim_time_s;
      setCurrentIndex(bestIdx);
    },
    [frames]
  );

  const restart = useCallback(() => {
    setIsPlaying(false);
    currentIndexRef.current = 0;
    playheadSimTimeRef.current = frames[0]?.sim_time_s ?? 0;
    setCurrentIndex(0);
  }, [frames]);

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
      const clamped = Math.max(0, Math.min(Math.max(0, frames.length - 1), idx));
      currentIndexRef.current = clamped;
      playheadSimTimeRef.current = frames[clamped]?.sim_time_s ?? 0;
      setCurrentIndex(clamped);
    },
    seekToTime,
    setSpeedMultiplier,
  };
}
