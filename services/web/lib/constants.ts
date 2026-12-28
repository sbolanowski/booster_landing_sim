/** Named UI, aerospace avionics, theme palette, and transport constants preventing magic numbers. */

export const DEFAULT_API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8200";

export const DEFAULT_WS_BASE_URL =
  process.env.NEXT_PUBLIC_WS_URL ?? "ws://localhost:8200";

/**
 * Official Aerospace Blue Cockpit Palette:
 * - Neon Blue:     #1F51FF | RGB(31, 81, 255)  | HSL(227, 100%, 56%)
 * - Sapphire Blue: #0F52BA | RGB(15, 82, 186)  | HSL(216, 85%, 39%)
 */
export const THEME_COLORS = {
  neonBlue: "#1F51FF",
  neonBlueBright: "#4D73FF",
  neonBlueDim: "rgba(31, 81, 255, 0.52)",
  neonBlueFill: "rgba(31, 81, 255, 0.16)",
  sapphireBlue: "#0F52BA",
  sapphireDeep: "#061A40",
  sapphireBorder: "rgba(15, 82, 186, 0.48)",
  sapphireGrid: "rgba(15, 82, 186, 0.24)",
} as const;

export const WS_RECONNECT_DELAY_MS = 1000;
export const COMMAND_HEARTBEAT_INTERVAL_MS = 40;
export const TELEMETRY_HISTORY_MAX_POINTS = 240;
export const TRAIL_MAX_POINTS = 800;
export const RAD_TO_DEG = 180 / Math.PI;
export const DEG_TO_RAD = Math.PI / 180;
export const FULL_CIRCLE_DEG = 360;
export const REPLAY_TICK_BASE_HZ = 25;
export const REPLAY_SPEED_OPTIONS = [0.5, 1, 2] as const;

export const BURN_PULSE_DURATION_MS = 1400;
export const BURN_PULSE_VZ_MPS = 5.5;

export const HUD_CONSTANTS = {
  pitchPxPerDeg: 4.5,
  compassPxPerDeg: 3.4,
  speedPxPerMps: 10,
  altitudePxPerM: 3.2,
  pitchRungsDeg: [-45, -30, -20, -10, 10, 20, 30, 45] as const,
} as const;

export const VIEWPORT_DEFAULTS = {
  fovDeg: 50,
  nearPlaneM: 0.4,
  farPlaneM: 68000,
  initialCameraPos: [48, 34, 54] as const,
  followOffset: [-34, 14, 36] as const,
  snapPadCameraPos: [30, 18, 30] as const,
  topDownCameraPos: [0.1, 130, 0.1] as const,
  coastCameraPos: [560, 420, 560] as const,
  groundSizeM: 640,
  groundDivisions: 32,
  padTexturePx: 1024,
} as const;
