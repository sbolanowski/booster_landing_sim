/** Typed REST client helpers for BoosterLanding-Sim public API gateway. */

import { DEFAULT_API_BASE_URL } from "@/lib/constants";
import type {
  BoosterCommandPayload,
  EpisodeDetail,
  EpisodeSummary,
  HealthResponse,
  PublicConfig,
  SasMode,
} from "@/lib/contracts";

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${DEFAULT_API_BASE_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`API ${path} failed (${response.status}): ${text}`);
  }
  return (await response.json()) as T;
}

export function fetchHealth(): Promise<HealthResponse> {
  return fetchJson<HealthResponse>("/health");
}

export function fetchPublicConfig(): Promise<PublicConfig> {
  return fetchJson<PublicConfig>("/api/v1/config");
}

export function sendBoosterCommand(
  payload: BoosterCommandPayload
): Promise<{ accepted: boolean }> {
  return fetchJson<{ accepted: boolean }>("/api/v1/simulation/command", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function triggerFlightTermination(): Promise<{ fts_active: boolean }> {
  return fetchJson<{ fts_active: boolean }>("/api/v1/simulation/fts", {
    method: "POST",
  });
}

export function setPropulsionArmed(armed: boolean): Promise<{ propulsion_armed: boolean }> {
  return fetchJson<{ propulsion_armed: boolean }>("/api/v1/simulation/arm", {
    method: "POST",
    body: JSON.stringify({ armed }),
  });
}

export function setLandingLegsDeployed(
  deployed: boolean
): Promise<{ deployed_requested: boolean; legs_state: string }> {
  return fetchJson<{ deployed_requested: boolean; legs_state: string }>(
    "/api/v1/simulation/legs",
    {
      method: "POST",
      body: JSON.stringify({ deployed }),
    }
  );
}

export function setGridFinsDeployed(
  deployed: boolean
): Promise<{ deployed_requested: boolean; grid_fins_state: string }> {
  return fetchJson<{ deployed_requested: boolean; grid_fins_state: string }>(
    "/api/v1/simulation/grid-fins",
    {
      method: "POST",
      body: JSON.stringify({ deployed }),
    }
  );
}

export function setAttitudeOverride(
  enabled: boolean
): Promise<{ attitude_override: boolean }> {
  return fetchJson<{ attitude_override: boolean }>("/api/v1/simulation/override", {
    method: "POST",
    body: JSON.stringify({ enabled }),
  });
}

export function setSasMode(mode: SasMode): Promise<{ sas_mode: SasMode }> {
  return fetchJson<{ sas_mode: SasMode }>("/api/v1/simulation/sas-mode", {
    method: "POST",
    body: JSON.stringify({ mode }),
  });
}

export function resetEpisode(
  seed: number,
  recordEpisode: boolean
): Promise<{ reset: boolean; run_id: string }> {
  return fetchJson<{ reset: boolean; run_id: string }>("/api/v1/simulation/reset", {
    method: "POST",
    body: JSON.stringify({ seed, record_episode: recordEpisode }),
  });
}

export function setRecordingState(
  enabled: boolean
): Promise<{ requested_recording: boolean; last_saved_summary: EpisodeSummary | null }> {
  return fetchJson<{ requested_recording: boolean; last_saved_summary: EpisodeSummary | null }>(
    "/api/v1/simulation/recording",
    {
      method: "POST",
      body: JSON.stringify({ enabled }),
    }
  );
}

export interface MissionScenarioPayload {
  name: string;
  target_pad: "LZ-1" | "ASDS-01";
  altitude_m: number;
  offset_east_m: number;
  offset_north_m: number;
  vx_mps: number;
  vy_mps: number;
  vz_mps: number;
  pitch_deg: number;
  propellant_pct: number;
  engine_config: 1 | 3 | 9;
  engine_out_index: number | null;
  wind_east_mps: number;
  wind_north_mps: number;
  wind_shear_scale: number;
  turbulence_intensity: number;
  sea_state: number;
  legs_deployed: boolean;
  grid_fins_deployed: boolean;
  seed: number;
}

export function setPropulsionConfig(
  engineConfig: 1 | 3 | 9,
  engineOutIndex: number | null
): Promise<{ engine_config: number; active_engines: number; engine_out_index: number | null }> {
  return fetchJson<{
    engine_config: number;
    active_engines: number;
    engine_out_index: number | null;
  }>("/api/v1/simulation/propulsion-config", {
    method: "POST",
    body: JSON.stringify({ engine_config: engineConfig, engine_out_index: engineOutIndex }),
  });
}

export function setEnvironmentConfig(payload: {
  wind_east_mps: number;
  wind_north_mps: number;
  wind_shear_scale: number;
  turbulence_intensity: number;
  sea_state: number;
  target_pad: "LZ-1" | "ASDS-01";
}): Promise<Record<string, unknown>> {
  return fetchJson<Record<string, unknown>>("/api/v1/simulation/environment", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function launchMissionScenario(
  payload: MissionScenarioPayload
): Promise<{ launched: boolean; run_id: string; target_pad: string }> {
  return fetchJson<{ launched: boolean; run_id: string; target_pad: string }>(
    "/api/v1/scenarios/launch",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function simulateMissionScenario(
  payload: MissionScenarioPayload
): Promise<{ simulated: boolean; summary: EpisodeSummary }> {
  return fetchJson<{ simulated: boolean; summary: EpisodeSummary }>(
    "/api/v1/scenarios/simulate",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
}

export function fetchReplayList(): Promise<EpisodeSummary[]> {
  return fetchJson<EpisodeSummary[]>("/api/v1/replays");
}

export function fetchReplayDetail(runId: string): Promise<EpisodeDetail> {
  return fetchJson<EpisodeDetail>(`/api/v1/replays/${encodeURIComponent(runId)}`);
}
