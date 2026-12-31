"use client";

import { decode as decodeMsgpack } from "@msgpack/msgpack";
import { type MutableRefObject, useEffect, useRef, useState } from "react";

import { fetchHealth, fetchPublicConfig } from "@/lib/apiClient";
import {
  DEFAULT_WS_BASE_URL,
  TELEMETRY_HISTORY_MAX_POINTS,
  WS_RECONNECT_DELAY_MS,
} from "@/lib/constants";
import type {
  CameraBundle,
  CameraFramePayload,
  HealthResponse,
  PublicConfig,
  TelemetryFrame,
} from "@/lib/contracts";

/** HUD React state commit interval (15 Hz); Three.js reads `liveTelemetryRef` at full WS rate. */
const HUD_COMMIT_INTERVAL_MS = 66;

export interface LiveStreamsState {
  health: HealthResponse | null;
  config: PublicConfig | null;
  isReplayOnly: boolean;
  telemWsConnected: boolean;
  telemetryEncoding: "msgpack" | "json";
  camWsConnected: boolean;
  liveTelemetry: TelemetryFrame | null;
  /** Latest full-rate telemetry frame ref for zero-re-render 60 FPS Three.js consumption. */
  liveTelemetryRef: MutableRefObject<TelemetryFrame | null>;
  liveHistory: TelemetryFrame[];
  cameras: CameraBundle | null;
}

interface BinaryCameraFrameWire {
  camera_id: string;
  width_px: number;
  height_px: number;
  jpeg_b64?: string;
  jpeg_bytes?: Uint8Array;
}

interface BinaryCameraBundleWire {
  run_id: string;
  seq: number;
  sim_time_s: number;
  interstage: BinaryCameraFrameWire;
  belly: BinaryCameraFrameWire;
  fiducials: CameraBundle["fiducials"];
}

function hydrateFrameBlobUrl(frame: BinaryCameraFrameWire): {
  frame: CameraFramePayload;
  blobUrl: string | null;
} {
  if (frame.jpeg_bytes instanceof Uint8Array && frame.jpeg_bytes.byteLength > 0) {
    const view = new Uint8Array(
      frame.jpeg_bytes.buffer,
      frame.jpeg_bytes.byteOffset,
      frame.jpeg_bytes.byteLength
    );
    const copy = new Uint8Array(view.byteLength);
    copy.set(view);
    const url = URL.createObjectURL(new Blob([copy], { type: "image/jpeg" }));
    return {
      frame: {
        camera_id: frame.camera_id,
        width_px: frame.width_px,
        height_px: frame.height_px,
        jpeg_b64: url,
      },
      blobUrl: url,
    };
  }
  return {
    frame: {
      camera_id: frame.camera_id,
      width_px: frame.width_px,
      height_px: frame.height_px,
      jpeg_b64: frame.jpeg_b64 ?? "",
    },
    blobUrl: null,
  };
}

/** Manages API bootstrap (`/health`, `/api/v1/config`) and live telemetry/camera WebSockets. */
export function useLiveStreams(camerasActive = true): LiveStreamsState {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [telemWsConnected, setTelemWsConnected] = useState(false);
  const [telemetryEncoding, setTelemetryEncoding] = useState<"msgpack" | "json">("msgpack");
  const [camWsConnected, setCamWsConnected] = useState(false);
  const [liveTelemetry, setLiveTelemetry] = useState<TelemetryFrame | null>(null);
  const [liveHistory, setLiveHistory] = useState<TelemetryFrame[]>([]);
  const [cameras, setCameras] = useState<CameraBundle | null>(null);
  const liveTelemetryRef = useRef<TelemetryFrame | null>(null);
  const historyRingRef = useRef<TelemetryFrame[]>([]);
  const lastHudCommitMsRef = useRef<number>(0);
  const encodingRef = useRef<"msgpack" | "json">("msgpack");
  const activeBlobUrlsRef = useRef<string[]>([]);
  const prevBlobUrlsRef = useRef<string[]>([]);

  const isReplayOnly = health?.sim_mode === "replay";

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      try {
        const [h, cfg] = await Promise.all([fetchHealth(), fetchPublicConfig()]);
        if (!active) return;
        setHealth(h);
        setConfig(cfg);
      } catch {
        // Gateway may still be booting
      }
    };
    void bootstrap();

    const poll = window.setInterval(() => {
      void fetchHealth()
        .then((h) => {
          if (active) setHealth(h);
        })
        .catch(() => undefined);
    }, 5000);

    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, []);

  useEffect(() => {
    if (isReplayOnly) {
      setTelemWsConnected(false);
      return;
    }

    let closed = false;
    let telemWs: WebSocket | null = null;
    let telemRetry: number | null = null;

    const connectTelemetry = () => {
      if (closed) return;
      telemWs = new WebSocket(`${DEFAULT_WS_BASE_URL}/ws/telemetry?format=msgpack`);
      telemWs.binaryType = "arraybuffer";
      telemWs.onopen = () => setTelemWsConnected(true);
      telemWs.onclose = () => {
        setTelemWsConnected(false);
        if (!closed) {
          telemRetry = window.setTimeout(connectTelemetry, WS_RECONNECT_DELAY_MS);
        }
      };
      telemWs.onmessage = (event) => {
        try {
          let frame: TelemetryFrame;
          let enc: "msgpack" | "json";
          if (event.data instanceof ArrayBuffer) {
            frame = decodeMsgpack(new Uint8Array(event.data)) as TelemetryFrame;
            enc = "msgpack";
          } else {
            frame = JSON.parse(String(event.data)) as TelemetryFrame;
            enc = "json";
          }
          if (enc !== encodingRef.current) {
            encodingRef.current = enc;
            setTelemetryEncoding(enc);
          }

          const prev = liveTelemetryRef.current;
          liveTelemetryRef.current = frame;

          // Update bounded history ring in-place (zero full-array copy on intermediate packets)
          const ring = historyRingRef.current;
          if (ring.length > 0 && ring[ring.length - 1].run_id !== frame.run_id) {
            ring.length = 0;
          }
          ring.push(frame);
          if (ring.length > TELEMETRY_HISTORY_MAX_POINTS) {
            ring.splice(0, ring.length - TELEMETRY_HISTORY_MAX_POINTS);
          }

          // Flush immediately on discrete safety/mode/run changes; otherwise throttle HUD to 15 Hz
          const nowMs = performance.now();
          const discreteChange =
            prev === null ||
            prev.run_id !== frame.run_id ||
            prev.mode !== frame.mode ||
            prev.reentry_phase !== frame.reentry_phase ||
            prev.recording !== frame.recording ||
            prev.safety.fts_active !== frame.safety.fts_active ||
            prev.safety.propulsion_armed !== frame.safety.propulsion_armed ||
            prev.safety.attitude_override !== frame.safety.attitude_override ||
            prev.safety.sas_mode !== frame.safety.sas_mode ||
            prev.surfaces.legs_state !== frame.surfaces.legs_state ||
            prev.surfaces.grid_fins_state !== frame.surfaces.grid_fins_state ||
            prev.last_landing?.sim_time_s !== frame.last_landing?.sim_time_s;

          if (discreteChange || nowMs - lastHudCommitMsRef.current >= HUD_COMMIT_INTERVAL_MS) {
            lastHudCommitMsRef.current = nowMs;
            setLiveTelemetry(frame);
            setLiveHistory(ring.slice());
          }
        } catch {
          // Ignore malformed payloads
        }
      };
    };

    connectTelemetry();

    return () => {
      closed = true;
      if (telemRetry !== null) window.clearTimeout(telemRetry);
      telemWs?.close();
    };
  }, [isReplayOnly]);

  useEffect(() => {
    const revokeAll = () => {
      for (const u of prevBlobUrlsRef.current) URL.revokeObjectURL(u);
      for (const u of activeBlobUrlsRef.current) URL.revokeObjectURL(u);
      prevBlobUrlsRef.current = [];
      activeBlobUrlsRef.current = [];
    };

    if (isReplayOnly || !camerasActive) {
      setCamWsConnected(false);
      setCameras(null);
      revokeAll();
      return;
    }

    let closed = false;
    let camWs: WebSocket | null = null;
    let camRetry: number | null = null;

    const connectCameras = () => {
      if (closed) return;
      camWs = new WebSocket(`${DEFAULT_WS_BASE_URL}/ws/cameras?format=msgpack`);
      camWs.binaryType = "arraybuffer";
      camWs.onopen = () => setCamWsConnected(true);
      camWs.onclose = () => {
        setCamWsConnected(false);
        if (!closed) {
          camRetry = window.setTimeout(connectCameras, WS_RECONNECT_DELAY_MS);
        }
      };
      camWs.onmessage = (event) => {
        try {
          let bundle: CameraBundle;
          const createdUrls: string[] = [];
          if (event.data instanceof ArrayBuffer) {
            const decoded = decodeMsgpack(new Uint8Array(event.data)) as BinaryCameraBundleWire;
            const inter = hydrateFrameBlobUrl(decoded.interstage);
            const belly = hydrateFrameBlobUrl(decoded.belly);
            if (inter.blobUrl) createdUrls.push(inter.blobUrl);
            if (belly.blobUrl) createdUrls.push(belly.blobUrl);
            bundle = {
              run_id: decoded.run_id,
              seq: decoded.seq,
              sim_time_s: decoded.sim_time_s,
              interstage: inter.frame,
              belly: belly.frame,
              fiducials: decoded.fiducials,
            };
          } else {
            bundle = JSON.parse(String(event.data)) as CameraBundle;
          }
          // Revoke two frames behind so live <img> never flickers while swapping src
          for (const oldUrl of prevBlobUrlsRef.current) {
            URL.revokeObjectURL(oldUrl);
          }
          prevBlobUrlsRef.current = activeBlobUrlsRef.current;
          activeBlobUrlsRef.current = createdUrls;
          setCameras(bundle);
        } catch {
          // Ignore malformed payloads
        }
      };
    };

    connectCameras();

    return () => {
      closed = true;
      if (camRetry !== null) window.clearTimeout(camRetry);
      camWs?.close();
      revokeAll();
    };
  }, [isReplayOnly, camerasActive]);

  return {
    health,
    config,
    isReplayOnly,
    telemWsConnected,
    telemetryEncoding,
    camWsConnected,
    liveTelemetry,
    liveTelemetryRef,
    liveHistory,
    cameras,
  };
}
