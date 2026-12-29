"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  sendBoosterCommand,
  setAttitudeOverride,
  setGridFinsDeployed,
  setLandingLegsDeployed,
  triggerFlightTermination,
} from "@/lib/apiClient";
import {
  BURN_PULSE_DURATION_MS,
  COMMAND_HEARTBEAT_INTERVAL_MS,
  DEFAULT_WS_BASE_URL,
  WS_RECONNECT_DELAY_MS,
} from "@/lib/constants";
import type { BoosterCommandPayload, PublicConfig } from "@/lib/contracts";

const ZERO_CMD: BoosterCommandPayload = {
  vx_mps: 0,
  vy_mps: 0,
  vz_mps: 0,
  yaw_rate_radps: 0,
  throttle_cmd: 0,
};

const MOMENTARY_BURN_THROTTLE_PCT = 70;
const THROTTLE_STEP_PCT = 5;

const HELD_CONTROL_CODES = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyQ",
  "KeyE",
  "Space",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

export interface BoosterControlState {
  activeKeys: Set<string>;
  /** Persistent KSP-style throttle latch in `[0, 100]` percent (default `0%` = engine cut). */
  throttlePct: number;
  /** Instantaneous commanded throttle `[0, 100]` accounting for momentary Space burn or HOP. */
  effectiveThrottlePct: number;
  setThrottlePct: (pct: number) => void;
  adjustThrottlePct: (deltaPct: number) => void;
  cutThrottle: () => void;
  wsConnected: boolean;
  latencyMs: number | null;
  burnPulseActive: boolean;
  setButtonVector: (cmd: BoosterCommandPayload) => void;
  triggerAscentPulse: () => void;
  toggleLandingLegs: (currentlyDeployed: boolean) => Promise<void>;
  toggleGridFins: (currentlyDeployed: boolean) => Promise<void>;
  toggleAttitudeOverride: (currentlyEnabled: boolean) => Promise<void>;
  triggerFts: () => Promise<void>;
}

function clampThrottlePct(pct: number): number {
  return Math.max(0, Math.min(100, Math.round(pct)));
}

/**
 * Low-latency WebSocket `/ws/command` Falcon 9 booster controller with KSP-style direct
 * throttle management:
 * - `Space` (hold): momentary 70%+ burn; releasing cuts immediately back to `throttlePct` (0% default)
 * - `Shift` / `Ctrl` (`F`): step throttle +5% / -5%
 * - `Z` / `X`: instant 100% FULL / 0% CUT (MECO)
 * - `WASD` / Arrows: TVC (burning) & RCS/Grid-Fin (coasting) attitude divert
 * - `Q` / `E`: roll/yaw rate
 * - `L`: toggle 4 landing legs (`DEPLOYED` / `STOWED`)
 * - `Esc`: Flight Termination System (`FTS`)
 */
export function useBoosterControl(
  config: PublicConfig | null,
  enabled: boolean,
  legsCurrentlyDeployed: boolean,
  gridFinsCurrentlyDeployed: boolean,
  overrideCurrentlyEnabled: boolean
): BoosterControlState {
  const [throttlePct, setThrottlePctState] = useState<number>(0);
  const [activeKeys, setActiveKeys] = useState<Set<string>>(new Set());
  const [wsConnected, setWsConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [burnPulseActive, setBurnPulseActive] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const activeKeysRef = useRef<Set<string>>(new Set());
  const buttonVecRef = useRef<BoosterCommandPayload>(ZERO_CMD);
  const throttlePctRef = useRef<number>(0);
  const burnTimerRef = useRef<number | null>(null);
  const burnActiveRef = useRef<boolean>(false);
  const legsDeployedRef = useRef<boolean>(legsCurrentlyDeployed);
  const gridFinsDeployedRef = useRef<boolean>(gridFinsCurrentlyDeployed);
  const overrideEnabledRef = useRef<boolean>(overrideCurrentlyEnabled);

  useEffect(() => {
    legsDeployedRef.current = legsCurrentlyDeployed;
  }, [legsCurrentlyDeployed]);

  useEffect(() => {
    gridFinsDeployedRef.current = gridFinsCurrentlyDeployed;
  }, [gridFinsCurrentlyDeployed]);

  useEffect(() => {
    overrideEnabledRef.current = overrideCurrentlyEnabled;
  }, [overrideCurrentlyEnabled]);

  // Reset persistent throttle to 0% whenever propulsion is disarmed or disabled
  useEffect(() => {
    if (!enabled) {
      throttlePctRef.current = 0;
      setThrottlePctState(0);
    }
  }, [enabled]);

  const dispatchCommand = useCallback(
    (cmd: BoosterCommandPayload) => {
      if (!enabled) return;
      const ws = wsRef.current;
      const nowMs = Date.now();
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ ...cmd, client_ts_ms: nowMs }));
      } else {
        void sendBoosterCommand(cmd).catch(() => undefined);
      }
    },
    [enabled]
  );

  const computeCurrentCommand = useCallback((): BoosterCommandPayload => {
    const maxXy = config?.testbench_control.max_horizontal_vel_mps ?? 14.0;
    const maxYaw = config?.testbench_control.max_yaw_rate_radps ?? 0.85;

    const keys = activeKeysRef.current;
    const btn = buttonVecRef.current;

    let vx = btn.vx_mps * maxXy;
    let vy = btn.vy_mps * maxXy;
    let yawRate = btn.yaw_rate_radps * maxYaw;

    if (keys.has("KeyW") || keys.has("ArrowUp")) vx += maxXy;
    if (keys.has("KeyS") || keys.has("ArrowDown")) vx -= maxXy;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) vy += maxXy;
    if (keys.has("KeyD") || keys.has("ArrowRight")) vy -= maxXy;
    if (keys.has("KeyQ")) yawRate += maxYaw;
    if (keys.has("KeyE")) yawRate -= maxYaw;

    const spaceHeld = keys.has("Space") || (btn.throttle_cmd ?? 0) > 0;
    let cmdThrottlePct = throttlePctRef.current;
    if (spaceHeld) {
      const btnThrottlePct = Math.round((btn.throttle_cmd ?? 0) * 100);
      cmdThrottlePct = Math.max(
        cmdThrottlePct,
        btnThrottlePct > 0 ? btnThrottlePct : MOMENTARY_BURN_THROTTLE_PCT
      );
    }
    if (burnActiveRef.current) {
      cmdThrottlePct = Math.max(cmdThrottlePct, MOMENTARY_BURN_THROTTLE_PCT);
    }

    return {
      vx_mps: Math.max(-maxXy, Math.min(maxXy, vx)),
      vy_mps: Math.max(-maxXy, Math.min(maxXy, vy)),
      vz_mps: 0.0,
      yaw_rate_radps: Math.max(-maxYaw, Math.min(maxYaw, yawRate)),
      throttle_cmd: Math.max(0, Math.min(1, cmdThrottlePct / 100)),
    };
  }, [config]);

  const cancelBurnPulse = useCallback(() => {
    if (burnTimerRef.current !== null) {
      window.clearTimeout(burnTimerRef.current);
      burnTimerRef.current = null;
    }
    burnActiveRef.current = false;
    setBurnPulseActive(false);
  }, []);

  const setThrottlePct = useCallback(
    (pct: number) => {
      const clamped = clampThrottlePct(pct);
      throttlePctRef.current = clamped;
      setThrottlePctState(clamped);
      dispatchCommand(computeCurrentCommand());
    },
    [computeCurrentCommand, dispatchCommand]
  );

  const adjustThrottlePct = useCallback(
    (deltaPct: number) => {
      setThrottlePct(throttlePctRef.current + deltaPct);
    },
    [setThrottlePct]
  );

  const cutThrottle = useCallback(() => {
    cancelBurnPulse();
    throttlePctRef.current = 0;
    setThrottlePctState(0);
    activeKeysRef.current = new Set();
    setActiveKeys(new Set());
    buttonVecRef.current = ZERO_CMD;
    dispatchCommand(ZERO_CMD);
  }, [cancelBurnPulse, dispatchCommand]);

  const triggerFts = useCallback(async () => {
    cutThrottle();
    await triggerFlightTermination();
  }, [cutThrottle]);

  const toggleLandingLegs = useCallback(async (currentlyDeployed: boolean) => {
    await setLandingLegsDeployed(!currentlyDeployed).catch(() => undefined);
  }, []);

  const toggleGridFins = useCallback(async (currentlyDeployed: boolean) => {
    await setGridFinsDeployed(!currentlyDeployed).catch(() => undefined);
  }, []);

  const toggleAttitudeOverride = useCallback(async (currentlyEnabled: boolean) => {
    await setAttitudeOverride(!currentlyEnabled).catch(() => undefined);
  }, []);

  const setButtonVector = useCallback(
    (cmd: BoosterCommandPayload) => {
      buttonVecRef.current = cmd;
      dispatchCommand(computeCurrentCommand());
    },
    [computeCurrentCommand, dispatchCommand]
  );

  const triggerAscentPulse = useCallback(() => {
    if (!enabled) return;
    cancelBurnPulse();
    burnActiveRef.current = true;
    setBurnPulseActive(true);
    dispatchCommand(computeCurrentCommand());
    burnTimerRef.current = window.setTimeout(() => {
      burnActiveRef.current = false;
      setBurnPulseActive(false);
      dispatchCommand(computeCurrentCommand());
    }, BURN_PULSE_DURATION_MS);
  }, [cancelBurnPulse, computeCurrentCommand, dispatchCommand, enabled]);

  useEffect(() => {
    if (!enabled) {
      setWsConnected(false);
      setLatencyMs(null);
      return;
    }

    let closed = false;
    let retryTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const ws = new WebSocket(`${DEFAULT_WS_BASE_URL}/ws/command`);
      wsRef.current = ws;

      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (wsRef.current === ws) wsRef.current = null;
        if (!closed) {
          retryTimer = window.setTimeout(connect, WS_RECONNECT_DELAY_MS);
        }
      };
      ws.onmessage = (event) => {
        try {
          const parsed = JSON.parse(String(event.data)) as {
            ack?: boolean;
            client_ts_ms?: number;
          };
          if (parsed.ack && typeof parsed.client_ts_ms === "number") {
            setLatencyMs(Math.max(1, Date.now() - parsed.client_ts_ms));
          }
        } catch {
          // Ignore non-JSON frames
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA")) {
        return;
      }

      if (event.code === "Escape") {
        event.preventDefault();
        void triggerFts();
        return;
      }

      if (event.code === "KeyL" && !event.repeat) {
        event.preventDefault();
        void toggleLandingLegs(legsDeployedRef.current);
        return;
      }

      if (event.code === "KeyG" && !event.repeat) {
        event.preventDefault();
        void toggleGridFins(gridFinsDeployedRef.current);
        return;
      }

      if (event.code === "KeyO" && !event.repeat) {
        event.preventDefault();
        void toggleAttitudeOverride(overrideEnabledRef.current);
        return;
      }

      // KSP-style throttle hotkeys
      if (event.code === "KeyZ" && !event.repeat) {
        event.preventDefault();
        setThrottlePct(100);
        return;
      }
      if (event.code === "KeyX" && !event.repeat) {
        event.preventDefault();
        setThrottlePct(0);
        return;
      }
      if (event.code === "ShiftLeft" || event.code === "ShiftRight") {
        event.preventDefault();
        adjustThrottlePct(THROTTLE_STEP_PCT);
        return;
      }
      if (event.code === "ControlLeft" || event.code === "KeyF") {
        event.preventDefault();
        adjustThrottlePct(-THROTTLE_STEP_PCT);
        return;
      }

      if (!HELD_CONTROL_CODES.has(event.code)) return;

      event.preventDefault();
      if (target && target.tagName === "BUTTON") {
        target.blur();
      }

      if (!activeKeysRef.current.has(event.code)) {
        const next = new Set(activeKeysRef.current);
        next.add(event.code);
        activeKeysRef.current = next;
        setActiveKeys(next);
        dispatchCommand(computeCurrentCommand());
      }
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (activeKeysRef.current.has(event.code)) {
        const next = new Set(activeKeysRef.current);
        next.delete(event.code);
        activeKeysRef.current = next;
        setActiveKeys(next);
        dispatchCommand(computeCurrentCommand());
      }
    };

    const onBlur = () => {
      cancelBurnPulse();
      activeKeysRef.current = new Set();
      setActiveKeys(new Set());
      buttonVecRef.current = ZERO_CMD;
      dispatchCommand(computeCurrentCommand());
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp, { capture: true });
    window.addEventListener("blur", onBlur);

    const heartbeat = window.setInterval(() => {
      const cmd = computeCurrentCommand();
      if (
        cmd.vx_mps !== 0 ||
        cmd.vy_mps !== 0 ||
        cmd.vz_mps !== 0 ||
        cmd.yaw_rate_radps !== 0 ||
        (cmd.throttle_cmd ?? 0) > 0
      ) {
        dispatchCommand(cmd);
      }
    }, COMMAND_HEARTBEAT_INTERVAL_MS);

    return () => {
      window.removeEventListener("keydown", onKeyDown, { capture: true });
      window.removeEventListener("keyup", onKeyUp, { capture: true });
      window.removeEventListener("blur", onBlur);
      window.clearInterval(heartbeat);
      cancelBurnPulse();
    };
  }, [
    adjustThrottlePct,
    cancelBurnPulse,
    computeCurrentCommand,
    dispatchCommand,
    enabled,
    setThrottlePct,
    toggleAttitudeOverride,
    toggleGridFins,
    toggleLandingLegs,
    triggerFts,
  ]);

  const effectiveThrottlePct = activeKeys.has("Space") || burnPulseActive
    ? Math.max(throttlePct, MOMENTARY_BURN_THROTTLE_PCT)
    : throttlePct;

  return {
    activeKeys,
    throttlePct,
    effectiveThrottlePct,
    setThrottlePct,
    adjustThrottlePct,
    cutThrottle,
    wsConnected,
    latencyMs,
    burnPulseActive,
    setButtonVector,
    triggerAscentPulse,
    toggleLandingLegs,
    toggleGridFins,
    toggleAttitudeOverride,
    triggerFts,
  };
}
