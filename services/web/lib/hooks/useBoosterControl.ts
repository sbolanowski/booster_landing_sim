"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  sendBoosterCommand,
  setLandingLegsDeployed,
  triggerFlightTermination,
} from "@/lib/apiClient";
import {
  BURN_PULSE_DURATION_MS,
  BURN_PULSE_VZ_MPS,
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
};

const CONTROLLED_CODES = new Set([
  "KeyW",
  "KeyA",
  "KeyS",
  "KeyD",
  "KeyQ",
  "KeyE",
  "KeyR",
  "KeyF",
  "Space",
  "ShiftLeft",
  "ShiftRight",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
]);

export interface BoosterControlState {
  activeKeys: Set<string>;
  speedScale: number;
  setSpeedScale: (scale: number) => void;
  wsConnected: boolean;
  latencyMs: number | null;
  burnPulseActive: boolean;
  setButtonVector: (cmd: BoosterCommandPayload) => void;
  sendZeroHold: () => void;
  triggerAscentPulse: () => void;
  toggleLandingLegs: (currentlyDeployed: boolean) => Promise<void>;
  triggerFts: () => Promise<void>;
}

/**
 * Low-latency WebSocket `/ws/command` booster flight controller supporting keyboard
 * TVC translation (`WASD`), vertical burn/descent (`Space`/`F`), roll (`Q`/`E`),
 * landing-leg deploy/stow (`L`), and Flight Termination System (`Esc`).
 */
export function useBoosterControl(
  config: PublicConfig | null,
  enabled: boolean,
  legsCurrentlyDeployed: boolean
): BoosterControlState {
  const [speedScale, setSpeedScale] = useState<number>(
    config?.testbench_control.default_speed_scale ?? 0.65
  );
  const [activeKeys, setActiveKeys] = useState<Set<string>>(new Set());
  const [wsConnected, setWsConnected] = useState(false);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [burnPulseActive, setBurnPulseActive] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const activeKeysRef = useRef<Set<string>>(new Set());
  const buttonVecRef = useRef<BoosterCommandPayload>(ZERO_CMD);
  const speedScaleRef = useRef<number>(speedScale);
  const burnTimerRef = useRef<number | null>(null);
  const burnActiveRef = useRef<boolean>(false);
  const legsDeployedRef = useRef<boolean>(legsCurrentlyDeployed);

  useEffect(() => {
    legsDeployedRef.current = legsCurrentlyDeployed;
  }, [legsCurrentlyDeployed]);

  useEffect(() => {
    if (config) {
      setSpeedScale(config.testbench_control.default_speed_scale);
      speedScaleRef.current = config.testbench_control.default_speed_scale;
    }
  }, [config]);

  useEffect(() => {
    speedScaleRef.current = speedScale;
  }, [speedScale]);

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
    const maxXy =
      (config?.testbench_control.max_horizontal_vel_mps ?? 14.0) * speedScaleRef.current;
    const maxZ =
      (config?.testbench_control.max_vertical_vel_mps ?? 10.0) * speedScaleRef.current;
    const maxYaw =
      (config?.testbench_control.max_yaw_rate_radps ?? 0.85) * speedScaleRef.current;

    const keys = activeKeysRef.current;
    const btn = buttonVecRef.current;

    let vx = btn.vx_mps * maxXy;
    let vy = btn.vy_mps * maxXy;
    let vz = btn.vz_mps * maxZ;
    let yawRate = btn.yaw_rate_radps * maxYaw;

    if (keys.has("KeyW") || keys.has("ArrowUp")) vx += maxXy;
    if (keys.has("KeyS") || keys.has("ArrowDown")) vx -= maxXy;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) vy += maxXy;
    if (keys.has("KeyD") || keys.has("ArrowRight")) vy -= maxXy;
    if (keys.has("Space") || keys.has("KeyR")) vz += maxZ;
    if (keys.has("ShiftLeft") || keys.has("ShiftRight") || keys.has("KeyF")) vz -= maxZ;
    if (keys.has("KeyQ")) yawRate += maxYaw;
    if (keys.has("KeyE")) yawRate -= maxYaw;

    if (burnActiveRef.current && vz === 0) {
      vz = BURN_PULSE_VZ_MPS;
    }

    return {
      vx_mps: Math.max(-maxXy, Math.min(maxXy, vx)),
      vy_mps: Math.max(-maxXy, Math.min(maxXy, vy)),
      vz_mps: Math.max(-maxZ, Math.min(maxZ, vz)),
      yaw_rate_radps: Math.max(-maxYaw, Math.min(maxYaw, yawRate)),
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

  const triggerFts = useCallback(async () => {
    cancelBurnPulse();
    activeKeysRef.current = new Set();
    setActiveKeys(new Set());
    buttonVecRef.current = ZERO_CMD;
    dispatchCommand(ZERO_CMD);
    await triggerFlightTermination();
  }, [cancelBurnPulse, dispatchCommand]);

  const toggleLandingLegs = useCallback(async (currentlyDeployed: boolean) => {
    await setLandingLegsDeployed(!currentlyDeployed).catch(() => undefined);
  }, []);

  const setButtonVector = useCallback(
    (cmd: BoosterCommandPayload) => {
      buttonVecRef.current = cmd;
      dispatchCommand(computeCurrentCommand());
    },
    [computeCurrentCommand, dispatchCommand]
  );

  const sendZeroHold = useCallback(() => {
    cancelBurnPulse();
    activeKeysRef.current = new Set();
    setActiveKeys(new Set());
    buttonVecRef.current = ZERO_CMD;
    dispatchCommand(ZERO_CMD);
  }, [cancelBurnPulse, dispatchCommand]);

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

      if (!CONTROLLED_CODES.has(event.code)) return;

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
      dispatchCommand(ZERO_CMD);
    };

    window.addEventListener("keydown", onKeyDown, { capture: true });
    window.addEventListener("keyup", onKeyUp, { capture: true });
    window.addEventListener("blur", onBlur);

    const heartbeat = window.setInterval(() => {
      const cmd = computeCurrentCommand();
      if (cmd.vx_mps !== 0 || cmd.vy_mps !== 0 || cmd.vz_mps !== 0 || cmd.yaw_rate_radps !== 0) {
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
    cancelBurnPulse,
    computeCurrentCommand,
    dispatchCommand,
    enabled,
    toggleLandingLegs,
    triggerFts,
  ]);

  return {
    activeKeys,
    speedScale,
    setSpeedScale,
    wsConnected,
    latencyMs,
    burnPulseActive,
    setButtonVector,
    sendZeroHold,
    triggerAscentPulse,
    toggleLandingLegs,
    triggerFts,
  };
}
