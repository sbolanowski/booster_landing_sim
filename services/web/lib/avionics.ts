/**
 * Pure avionics and coordinate-frame transformation utilities shared across HUD, PFD,
 * Digital Twin 3D rendering, and Vitest unit tests.
 */

import { EARTH_RADIUS_M, FULL_CIRCLE_DEG, RAD_TO_DEG } from "@/lib/constants";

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

export interface BallisticArcPrediction {
  /** Predicted future trajectory samples in World ENU `(x, y, z)` meters. */
  pointsEnu: Array<[number, number, number]>;
  /** Predicted peak altitude point `(x, y, z)` in World ENU meters. */
  apogeeEnu: [number, number, number];
  /** Predicted peak altitude above spherical Earth surface in meters. */
  apogeeAltM: number;
  /** Predicted touchdown/impact point `(x, y, z)` on spherical Earth surface, if reached. */
  impactEnu: [number, number, number] | null;
}

const ISA_RHO_SL = 1.225;
const ISA_SCALE_HEIGHT_M = 8500;
const BALLISTIC_DRAG_COEFF_OVER_MASS = 0.00022;
const BALLISTIC_SURFACE_Z_M = 0.36;

/**
 * Predict the booster's instantaneous ballistic / suborbital trajectory curve in the
 * simulator's altitude-conformed ENU coordinate frame (`z = 0` = local ground/ocean
 * datum everywhere, matching MuJoCo gravity along `-Z` and `enuToThreeCurvedCoords`).
 * Uses inverse-square altitude gravity and exponential ISA atmospheric drag, stopping
 * cleanly at exact local surface contact (`z = 0.36 m`) with linear impact interpolation.
 */
export function predictBallisticArcEnu(
  xM: number,
  yM: number,
  zM: number,
  vxMps: number,
  vyMps: number,
  vzMps: number,
  maxSteps = 200
): BallisticArcPrediction {
  let x = xM;
  let y = yM;
  let z = zM;
  let vx = vxMps;
  let vy = vyMps;
  let vz = vzMps;

  const pointsEnu: Array<[number, number, number]> = [[x, y, z]];
  let apogeeAltM = z;
  let apogeeEnu: [number, number, number] = [x, y, z];
  let impactEnu: [number, number, number] | null = null;

  if (z <= BALLISTIC_SURFACE_Z_M && vz <= 0) {
    impactEnu = [x, y, BALLISTIC_SURFACE_Z_M];
    return { pointsEnu, apogeeEnu, apogeeAltM, impactEnu };
  }

  for (let step = 0; step < maxSteps; step++) {
    const speed = Math.hypot(vx, vy, vz);
    const alt = Math.max(0, z);

    // Tight adaptive timestep for smooth orbital & terminal-landing curves
    const dt = Math.max(0.12, Math.min(4.8, 0.14 + alt * 0.0005 + speed * 0.0015));

    const rRatio = EARTH_RADIUS_M / (EARTH_RADIUS_M + alt);
    const gMag = STANDARD_GRAVITY_MPS2 * rRatio * rRatio;
    let ax = 0;
    let ay = 0;
    let az = -gMag;

    if (alt < 90000 && speed > 0.1) {
      const rho = ISA_RHO_SL * Math.exp(-alt / ISA_SCALE_HEIGHT_M);
      const dragFactor = 0.5 * rho * speed * BALLISTIC_DRAG_COEFF_OVER_MASS;
      ax -= dragFactor * vx;
      ay -= dragFactor * vy;
      az -= dragFactor * vz;
    }

    // Symplectic Euler integration in local-vertical ENU
    const vxNext = vx + ax * dt;
    const vyNext = vy + ay * dt;
    const vzNext = vz + az * dt;
    const xNext = x + vxNext * dt;
    const yNext = y + vyNext * dt;
    const zNext = z + vzNext * dt;

    if (zNext > apogeeAltM) {
      apogeeAltM = zNext;
      apogeeEnu = [xNext, yNext, zNext];
    }

    if (zNext <= BALLISTIC_SURFACE_Z_M && vzNext <= 0) {
      const denom = Math.max(1e-6, z - zNext);
      const frac = Math.max(0, Math.min(1, (z - BALLISTIC_SURFACE_Z_M) / denom));
      const ix = x + (xNext - x) * frac;
      const iy = y + (yNext - y) * frac;
      impactEnu = [ix, iy, BALLISTIC_SURFACE_Z_M];
      pointsEnu.push(impactEnu);
      break;
    }

    vx = vxNext;
    vy = vyNext;
    vz = vzNext;
    x = xNext;
    y = yNext;
    z = zNext;
    pointsEnu.push([x, y, z]);
  }

  return {
    pointsEnu,
    apogeeEnu,
    apogeeAltM,
    impactEnu,
  };
}

const EARTH_MU_M3PS2 = 3.986004418e14;
const CAPE_CANAVERAL_LAT_RAD = (28.608389 * Math.PI) / 180;
const EARTH_POLAR_AXIS_Y = Math.sin(CAPE_CANAVERAL_LAT_RAD);
const EARTH_POLAR_AXIS_Z = -Math.cos(CAPE_CANAVERAL_LAT_RAD);

export interface TwoBodyOrbitPrediction {
  /** Predicted Keplerian trajectory points in Three.js Y-up world coordinates `(x, y, z)`. */
  pointsThree: Array<[number, number, number]>;
  /** True when periapsis clears Earth's surface (`periapsisAltM > 1 km`) and the orbit closes 360°. */
  isClosedOrbit: boolean;
  /** Osculating apoapsis altitude above spherical Earth surface (m). */
  apoapsisAltM: number;
  /** Osculating periapsis altitude above spherical Earth surface (m). */
  periapsisAltM: number;
  /** Orbital eccentricity `e` (`0` = circular, `<1` = elliptical, `>=1` = escape). */
  eccentricity: number;
  /** Semi-major axis `a` in meters (`Infinity` if parabolic/hyperbolic). */
  semiMajorAxisM: number;
  /** Geocentric orbital inclination `i` in degrees relative to Earth's equatorial plane (`28.6°` due-East from LC-39A). */
  inclinationDeg: number;
  /** Full Keplerian orbital period `T` in seconds (`null` if unbound / hyperbolic). */
  orbitalPeriodS: number | null;
  /** Osculating apoapsis position in Three.js world coordinates (if elliptical & ahead/closed). */
  apoapsisThree: [number, number, number] | null;
  /** Osculating periapsis position in Three.js world coordinates (when closed orbit). */
  periapsisThree: [number, number, number] | null;
  /** Predicted spherical-Earth surface impact position in Three.js world coordinates, or `null` if orbital. */
  impactThree: [number, number, number] | null;
}

/**
 * Analytical Two-Body Keplerian orbital propagator in Three.js Y-up world coordinates
 * around Earth's spherical center `(0, -EARTH_RADIUS_M, 0)`.
 *
 * - For suborbital high-altitude trajectories (`periapsis <= surface`), propagates the exact
 *   osculating Keplerian ellipse forward to spherical-Earth surface impact.
 * - For orbital trajectories (`periapsis > 1 km`, e.g. Stage 2 300 km LEO), propagates the
 *   full 360° (`2π`) closed conic ring wrapping completely around the Earth!
 */
export function propagateTwoBodyOrbitThree(
  posThree: readonly [number, number, number],
  velThree: readonly [number, number, number],
  steps = 180,
  earthCenterY = -EARTH_RADIUS_M
): TwoBodyOrbitPrediction {
  const rx = posThree[0];
  const ry = posThree[1] - earthCenterY;
  const rz = posThree[2];
  const rMag = Math.hypot(rx, ry, rz);

  const vx = velThree[0];
  const vy = velThree[1];
  const vz = velThree[2];
  const vMag = Math.hypot(vx, vy, vz);

  const curAlt = Math.max(0, rMag - EARTH_RADIUS_M);
  if (rMag < EARTH_RADIUS_M * 0.5 || vMag < 1.0) {
    return {
      pointsThree: [[posThree[0], posThree[1], posThree[2]]],
      isClosedOrbit: false,
      apoapsisAltM: curAlt,
      periapsisAltM: curAlt,
      eccentricity: 0,
      semiMajorAxisM: rMag,
      inclinationDeg: 28.6,
      orbitalPeriodS: null,
      apoapsisThree: null,
      periapsisThree: null,
      impactThree: null,
    };
  }

  // Specific angular momentum h = r x v
  const hx = ry * vz - rz * vy;
  const hy = rz * vx - rx * vz;
  const hz = rx * vy - ry * vx;
  const hMag = Math.hypot(hx, hy, hz);

  // Guard purely vertical/radial flight (h ~ 0) so we never divide by zero
  if (hMag < 1e-2 * rMag) {
    return {
      pointsThree: [[posThree[0], posThree[1], posThree[2]]],
      isClosedOrbit: false,
      apoapsisAltM: curAlt,
      periapsisAltM: -EARTH_RADIUS_M,
      eccentricity: 1,
      semiMajorAxisM: rMag * 0.5,
      inclinationDeg: 28.6,
      orbitalPeriodS: null,
      apoapsisThree: null,
      periapsisThree: null,
      impactThree: null,
    };
  }

  // Eccentricity vector e = (v x h) / mu - r / |r|
  const vhx = vy * hz - vz * hy;
  const vhy = vz * hx - vx * hz;
  const vhz = vx * hy - vy * hx;
  const ex = vhx / EARTH_MU_M3PS2 - rx / rMag;
  const ey = vhy / EARTH_MU_M3PS2 - ry / rMag;
  const ez = vhz / EARTH_MU_M3PS2 - rz / rMag;
  const e = Math.hypot(ex, ey, ez);

  const p = (hMag * hMag) / EARTH_MU_M3PS2;
  const rp = p / (1 + e);
  const periapsisAltM = rp - EARTH_RADIUS_M;
  const ra = e < 0.9995 ? p / Math.max(1e-6, 1 - e) : Infinity;
  const apoapsisAltM = Number.isFinite(ra) ? ra - EARTH_RADIUS_M : Infinity;

  // Orthonormal perifocal basis (P = periapsis unit vector, Q = h_hat x P along prograde motion)
  const hUx = hx / hMag;
  const hUy = hy / hMag;
  const hUz = hz / hMag;

  // Geocentric orbital inclination relative to Earth's equatorial plane (28.6° due-East from LC-39A)
  const cosIncl = Math.max(-1, Math.min(1, hUy * EARTH_POLAR_AXIS_Y + hUz * EARTH_POLAR_AXIS_Z));
  const inclinationDeg = Math.acos(cosIncl) * RAD_TO_DEG;

  const semiMajorAxisM = e < 0.9995 ? p / Math.max(1e-6, 1 - e * e) : Infinity;
  const orbitalPeriodS =
    Number.isFinite(semiMajorAxisM) && semiMajorAxisM > 0
      ? 2 * Math.PI * Math.sqrt((semiMajorAxisM * semiMajorAxisM * semiMajorAxisM) / EARTH_MU_M3PS2)
      : null;
  let px: number;
  let py: number;
  let pz: number;
  if (e > 1e-5) {
    px = ex / e;
    py = ey / e;
    pz = ez / e;
  } else {
    px = rx / rMag;
    py = ry / rMag;
    pz = rz / rMag;
  }
  const qx = hUy * pz - hUz * py;
  const qy = hUz * px - hUx * pz;
  const qz = hUx * py - hUy * px;

  const nu0 = Math.atan2(rx * qx + ry * qy + rz * qz, rx * px + ry * py + rz * pz);
  const twoPi = Math.PI * 2;
  const nu0Pos = ((nu0 % twoPi) + twoPi) % twoPi;

  const isClosedOrbit = e < 0.999 && periapsisAltM > 1_000;
  let deltaNuMax = twoPi;
  let hasImpact = false;

  if (!isClosedOrbit) {
    if (periapsisAltM <= 1_000 && e > 1e-5) {
      // Exact descending surface crossing r(nu) = EARTH_RADIUS_M -> nuImp = 2*pi - acos((p/R - 1)/e)
      const cosNuImp = Math.max(-1, Math.min(1, (p / EARTH_RADIUS_M - 1) / e));
      const alpha = Math.acos(cosNuImp);
      const nuImp = twoPi - alpha;
      deltaNuMax = nu0Pos < nuImp ? nuImp - nu0Pos : 0;
      hasImpact = deltaNuMax > 1e-5;
    } else if (e >= 0.999) {
      // Hyperbolic escape: propagate smoothly toward outgoing asymptote
      const nuAsymp = Math.acos(Math.max(-1, Math.min(1, -1 / e))) - 0.14;
      deltaNuMax = Math.max(0.05, Math.min(2.2, nuAsymp - nu0));
    }
  }

  const evalOrbitAtNu = (nu: number): [number, number, number] => {
    const denom = Math.max(1e-5, 1 + e * Math.cos(nu));
    const r = p / denom;
    const cn = Math.cos(nu);
    const sn = Math.sin(nu);
    return [
      r * (cn * px + sn * qx),
      earthCenterY + r * (cn * py + sn * qy),
      r * (cn * pz + sn * qz),
    ];
  };

  const safeSteps = Math.max(16, steps);
  const pointsThree: Array<[number, number, number]> = [];
  pointsThree.push([posThree[0], posThree[1], posThree[2]]);

  if (deltaNuMax > 1e-5) {
    for (let k = 1; k <= safeSteps; k++) {
      if (k === safeSteps && isClosedOrbit) {
        pointsThree.push([posThree[0], posThree[1], posThree[2]]);
      } else {
        const nu = nu0 + (k / safeSteps) * deltaNuMax;
        pointsThree.push(evalOrbitAtNu(nu));
      }
    }
  }

  // Apoapsis lies at nu = PI; periapsis lies at nu = 0
  let apoapsisThree: [number, number, number] | null = null;
  let periapsisThree: [number, number, number] | null = null;
  if (e < 0.999 && Number.isFinite(ra)) {
    const distToApo = ((Math.PI - nu0Pos) + twoPi) % twoPi;
    if (isClosedOrbit || distToApo < deltaNuMax) {
      apoapsisThree = evalOrbitAtNu(Math.PI);
    }
    if (isClosedOrbit) {
      periapsisThree = evalOrbitAtNu(0);
    }
  }

  const impactThree =
    hasImpact && pointsThree.length > 1 ? pointsThree[pointsThree.length - 1] : null;

  return {
    pointsThree,
    isClosedOrbit,
    apoapsisAltM,
    periapsisAltM,
    eccentricity: e,
    semiMajorAxisM,
    inclinationDeg,
    orbitalPeriodS,
    apoapsisThree,
    periapsisThree,
    impactThree,
  };
}

/**
 * Determine whether local Cape Canaveral ENU `(xM=East, yM=North)` coordinates lie over
 * the Atlantic Ocean (east of the Cape Canaveral shoreline `x > 680 - 0.24 * y` or offshore
 * around `ASDS-01`) vs. Cape Canaveral terrestrial ground (`LZ-1`, `LC-39A`, inland Florida).
 */
export function isAtlanticOceanEnu(xM: number, yM: number, targetPad?: string): boolean {
  if (targetPad === "ASDS-01" && xM > 15_000) {
    return true;
  }
  const shorelineEastM = 680.0 - 0.24 * yM;
  return xM > shorelineEastM;
}

export interface CrashDetectionInput {
  simTimeS: number;
  xM: number;
  yM: number;
  zM: number;
  aglM: number;
  qw: number;
  qx: number;
  qy: number;
  qz: number;
  vxMps: number;
  vyMps: number;
  vzMps: number;
  prevVzMps: number;
  recentPeakDownMps: number;
  recentPeakSpeedMps: number;
  landingClassification?: string;
  landingImpactVzMps?: number;
  maxLegCrushPct?: number;
  targetPad?: string;
  padDeckZM?: number;
}

export interface CrashDetectionResult {
  crashed: boolean;
  isWater: boolean;
  intensity: number;
  /** Signed axial offset along booster body +Z from CoM to the impacting end (`-24` tail, `+22` nose, `0` side). */
  impactBodyOffsetM: number;
  /** Lowest point of the 41 m hull (tail, nose, or sidewall) above the local surface (m). */
  minHullAltM: number;
}

/**
 * Robust multi-mode Falcon 9 crash / RUD detector catching:
 * 1. High-speed vertical or oblique slams (even if MuJoCo bounces between 20 Hz telemetry packets).
 * 2. Non-leg hull impacts (nose-first dive, interstage contact, sideways fuselage belly-flop, or tip-over).
 * 3. Hard-landing / crush-core structural collapse (`HARD_LANDING` / `TIP_OVER`).
 * Guaranteed NOT to false-trigger on nominal upright `SOFT_LANDING` touchdowns (`vz < 3 m/s`, `tilt < 15°`).
 */
export function evaluateBoosterCrash(inp: CrashDetectionInput): CrashDetectionResult {
  const deckZ = inp.padDeckZM ?? 0.36;
  // Body +Z vertical component in World ENU (+1 upright, 0 horizontal, -1 inverted nose-down)
  const bz = Math.max(-1, Math.min(1, 1 - 2 * (inp.qx * inp.qx + inp.qy * inp.qy)));
  const tiltDeg = Math.acos(bz) * RAD_TO_DEG;

  const tailAltM = inp.zM - bz * 24.4 - deckZ;
  const noseAltM = inp.zM + bz * 22.6 - deckZ;
  const sideAltM = inp.zM - 2.0 - deckZ;
  const minHullAltM = Math.min(inp.aglM, tailAltM, noseAltM, sideAltM);

  const isWater = isAtlanticOceanEnu(inp.xM, inp.yM, inp.targetPad);
  const curSpd = Math.hypot(inp.vxMps, inp.vyMps, inp.vzMps);
  const impactBodyOffsetM =
    noseAltM < tailAltM - 2.0 ? 22.0 : Math.abs(bz) < 0.35 ? 0.0 : -23.5;

  if (inp.simTimeS <= 0.35) {
    return { crashed: false, isWater, intensity: 0, impactBodyOffsetM, minHullAltM };
  }

  const downNow = Math.max(0, -inp.vzMps);
  const peakDown = Math.max(downNow, Math.max(0, -inp.prevVzMps), inp.recentPeakDownMps);
  const peakSpd = Math.max(curSpd, inp.recentPeakSpeedMps);
  const deltaVzUp = inp.vzMps - inp.prevVzMps;

  // 1. Direct high-speed contact at surface (tail, legs, or hull hitting at >= 6.5 m/s)
  const fastDirectContact = minHullAltM <= 2.4 && (downNow >= 6.5 || peakDown >= 7.0);

  // 2. Sudden collision impulse / MuJoCo ground bounce between 20 Hz telemetry frames
  const bounceImpulseCrash =
    minHullAltM <= 14.0 &&
    ((inp.prevVzMps <= -6.5 && deltaVzUp >= 6.0) ||
      (inp.recentPeakDownMps >= 9.0 && inp.vzMps > -2.0 && minHullAltM <= 8.0) ||
      (peakSpd >= 14.0 && curSpd < peakSpd * 0.55 && minHullAltM <= 6.0));

  // 3. Non-leg fuselage impact: nose/interstage touching ground/water OR severe tilt hitting surface
  const noseOrSideImpact =
    noseAltM <= 2.2 ||
    (tiltDeg >= 42.0 && minHullAltM <= 2.0 && (peakSpd >= 2.2 || tiltDeg >= 62.0));

  // 4. Backend landing monitor structural failure (HARD_LANDING with high speed / crush-core or TIP_OVER)
  const cls = inp.landingClassification ?? "";
  const structuralFailure =
    cls === "TIP_OVER" ||
    (cls === "HARD_LANDING" &&
      ((inp.landingImpactVzMps ?? 0) >= 4.5 || (inp.maxLegCrushPct ?? 0) >= 0.55));

  const crashed =
    fastDirectContact || bounceImpulseCrash || noseOrSideImpact || structuralFailure;
  const effSpd = Math.max(peakDown, peakSpd, inp.landingImpactVzMps ?? 0, 12.0);
  const intensity = crashed ? Math.max(0.75, Math.min(1.65, effSpd / 26.0)) : 0;

  return {
    crashed,
    isWater,
    intensity,
    impactBodyOffsetM,
    minHullAltM,
  };
}
