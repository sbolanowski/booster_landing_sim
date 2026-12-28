/**
 * Pure avionics and coordinate-frame transformation utilities shared across HUD, PFD,
 * Digital Twin 3D rendering, and Vitest unit tests.
 */

import { FULL_CIRCLE_DEG, RAD_TO_DEG } from "@/lib/constants";

const HALF_CIRCLE_DEG = 180;
const NORTH_ENU_OFFSET_DEG = 90;
const DEFAULT_PAD_TOLERANCE_M = 0.55;
const DEFAULT_MAX_PFD_PITCH_DEG = 45;

export interface HomeNavigationMetrics {
  /** Horizontal Euclidean distance from UAV to landing pad center in meters. */
  distanceM: number;
  /** True aviation compass bearing from UAV to pad in `[0, 360)` (0°=North, 90°=East). */
  bearingDeg: number;
  /** Signed relative bearing from current UAV nose heading in `[-180, +180]`. */
  relativeDeg: number;
  /** True when horizontal distance is within the configured pad tolerance radius. */
  isOverPad: boolean;
}

/**
 * Convert World ENU yaw in radians (`0 = East (+X)`, CCW positive) into standard
 * aviation compass heading in `[0, 360)` degrees (`0° = North (+Y)`, CW positive).
 */
export function normalizeHeadingDeg(yawRad: number): number {
  const raw = NORTH_ENU_OFFSET_DEG - yawRad * RAD_TO_DEG;
  return ((raw % FULL_CIRCLE_DEG) + FULL_CIRCLE_DEG) % FULL_CIRCLE_DEG;
}

/**
 * Wrap any signed angular difference in degrees into the shortest-turn range `[-180, +180]`.
 */
export function wrapSignedAngleDeg(angleDeg: number): number {
  const wrapped = ((angleDeg + HALF_CIRCLE_DEG) % FULL_CIRCLE_DEG + FULL_CIRCLE_DEG) % FULL_CIRCLE_DEG;
  return wrapped - HALF_CIRCLE_DEG;
}

/**
 * Compute horizontal distance, true compass bearing, and nose-relative bearing
 * from the UAV's current World ENU `(x, y)` position to the landing pad `(padX, padY)`.
 */
export function computeHomeNavigation(
  xM: number,
  yM: number,
  yawRad: number,
  padXM = 0,
  padYM = 0,
  padToleranceM = DEFAULT_PAD_TOLERANCE_M
): HomeNavigationMetrics {
  const dx = padXM - xM;
  const dy = padYM - yM;
  const distanceM = Math.hypot(dx, dy);
  const headingDeg = normalizeHeadingDeg(yawRad);

  if (distanceM < 1e-4) {
    return {
      distanceM: 0,
      bearingDeg: headingDeg,
      relativeDeg: 0,
      isOverPad: true,
    };
  }

  // World ENU vector (dx=East, dy=North) -> aviation bearing (0°=North, clockwise)
  const bearingRaw = Math.atan2(dx, dy) * RAD_TO_DEG;
  const bearingDeg = ((bearingRaw % FULL_CIRCLE_DEG) + FULL_CIRCLE_DEG) % FULL_CIRCLE_DEG;
  const relativeDeg = wrapSignedAngleDeg(bearingDeg - headingDeg);

  return {
    distanceM,
    bearingDeg,
    relativeDeg,
    isOverPad: distanceM <= padToleranceM,
  };
}

/**
 * Map World ENU coordinates `(x=East, y=North, z=Up)` into Three.js right-handed
 * Y-up scene coordinates `(X=East, Y=Up, Z=South)`.
 */
export function enuToThreeCoords(x: number, y: number, z: number): [number, number, number] {
  return [x, z, y === 0 ? 0 : -y];
}

/**
 * Map a unit orientation quaternion `(qw, qx, qy, qz)` from World ENU into Three.js
 * Y-up quaternion format `(x, y, z, w)` for singularity-free 360-degree flips & rolls.
 */
export function enuQuaternionToThree(
  qw: number,
  qx: number,
  qy: number,
  qz: number
): [number, number, number, number] {
  return [qx, qz, qy === 0 ? 0 : -qy, qw];
}

/** Clamp PFD pitch display angle symmetrically to `[-maxDeg, +maxDeg]`. */
export function clampPitchDeg(pitchDeg: number, maxDeg = DEFAULT_MAX_PFD_PITCH_DEG): number {
  return Math.max(-maxDeg, Math.min(maxDeg, pitchDeg));
}

/**
 * Compute the rocket nose (`+Z_body`) elevation angle above the local horizontal plane
 * in `[-90°, +90°]` from a World ENU unit quaternion `(qw, qx, qy, qz)`.
 * Upright vertical on the launch/landing pad returns `+90°` (zenith); horizontal returns `0°`.
 */
export function computeRocketElevationDeg(
  qw: number,
  qx: number,
  qy: number,
  qz: number
): number {
  const norm = Math.hypot(qw, qx, qy, qz) || 1;
  const w = qw / norm;
  const x = qx / norm;
  const y = qy / norm;
  const z = qz / norm;
  // Z-component of R_body_to_world * [0, 0, 1]^T = 1 - 2*(x^2 + y^2)
  const bodyZWorldZ = Math.max(-1, Math.min(1, 1 - 2 * (x * x + y * y)));
  return Math.asin(bodyZWorldZ) * RAD_TO_DEG;
}

/**
 * Compute total tilt angle away from upright `+Z_W` vertical in `[0°, 180°]`
 * from a World ENU unit quaternion `(qw, qx, qy, qz)`.
 */
export function computeRocketTiltDeg(
  qw: number,
  qx: number,
  qy: number,
  qz: number
): number {
  const norm = Math.hypot(qw, qx, qy, qz) || 1;
  const x = qx / norm;
  const y = qy / norm;
  const bodyZWorldZ = Math.max(-1, Math.min(1, 1 - 2 * (x * x + y * y)));
  return Math.acos(bodyZWorldZ) * RAD_TO_DEG;
}

const STANDARD_GRAVITY_MPS2 = 9.80665;

export interface BoosterKinematics {
  /** Planar horizontal ground speed `hypot(vx, vy)` in m/s. */
  horizontalSpeedMps: number;
  /** Signed vertical speed `vz` in m/s (positive climbing, negative descending). */
  verticalSpeedMps: number;
  /** Total 3D speed `hypot(vx, vy, vz)` in m/s. */
  totalSpeedMps: number;
  /** Instantaneous Thrust-to-Weight Ratio (`T / (m * g0)`). */
  twr: number;
  /** Estimated ballistic time-to-impact in seconds while descending (`null` if not descending). */
  timeToImpactS: number | null;
}

/**
 * Compute KSP-style booster kinematics: horizontal speed, vertical speed, total speed,
 * instantaneous TWR, and ballistic time-to-impact (`TTI`) under standard gravity.
 */
export function computeBoosterKinematics(
  vx: number,
  vy: number,
  vz: number,
  aglM: number,
  thrustKn: number,
  totalMassKg: number
): BoosterKinematics {
  const horizontalSpeedMps = Math.hypot(vx, vy);
  const totalSpeedMps = Math.hypot(horizontalSpeedMps, vz);
  const weightN = Math.max(1, totalMassKg * STANDARD_GRAVITY_MPS2);
  const twr = (Math.max(0, thrustKn) * 1000) / weightN;

  let timeToImpactS: number | null = null;
  if (aglM > 0.4 && vz < -0.3) {
    // Solve 0.5*g*t^2 + |vz|*t - agl = 0 for positive t
    const downSpeed = -vz;
    const disc = downSpeed * downSpeed + 2 * STANDARD_GRAVITY_MPS2 * aglM;
    timeToImpactS = (-downSpeed + Math.sqrt(disc)) / STANDARD_GRAVITY_MPS2;
  }

  return {
    horizontalSpeedMps,
    verticalSpeedMps: vz,
    totalSpeedMps,
    twr,
    timeToImpactS,
  };
}

const METERS_PER_DEG_LAT = 111132.954;
const METERS_PER_DEG_LON_EQ = 111319.491;

/**
 * Convert local World ENU `(xM=East, yM=North)` offsets relative to SpaceX LC-13 / LZ-1
 * into WGS84 geodetic coordinates `(latDeg, lonDeg)`.
 */
export function enuToLatLon(
  xM: number,
  yM: number,
  originLatDeg = 28.4857,
  originLonDeg = -80.5428
): { latDeg: number; lonDeg: number } {
  const latDeg = originLatDeg + yM / METERS_PER_DEG_LAT;
  const lonDeg =
    originLonDeg + xM / (METERS_PER_DEG_LON_EQ * Math.cos((originLatDeg * Math.PI) / 180));
  return { latDeg, lonDeg };
}
