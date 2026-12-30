"use client";

import { decode as decodeMsgpack } from "@msgpack/msgpack";
import { useEffect, useRef, useState } from "react";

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

export interface LiveStreamsState {
  health: HealthResponse | null;
  config: PublicConfig | null;
  isReplayOnly: boolean;
  telemWsConnected: boolean;
  telemetryEncoding: "msgpack" | "json";
  camWsConnected: boolean;
  liveTelemetry: TelemetryFrame | null;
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
          if (event.data instanceof ArrayBuffer) {
            frame = decodeMsgpack(new Uint8Array(event.data)) as TelemetryFrame;
            setTelemetryEncoding("msgpack");
          } else {
            frame = JSON.parse(String(event.data)) as TelemetryFrame;
            setTelemetryEncoding("json");
          }
          setLiveTelemetry(frame);
          setLiveHistory((prev) => {
            if (prev.length > 0 && prev[prev.length - 1].run_id !== frame.run_id) {
              return [frame];
            }
            const next = [...prev, frame];
            return next.length > TELEMETRY_HISTORY_MAX_POINTS
              ? next.slice(next.length - TELEMETRY_HISTORY_MAX_POINTS)
              : next;
          });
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
    liveHistory,
    cameras,
  };
}
