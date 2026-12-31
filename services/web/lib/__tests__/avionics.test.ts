import { describe, expect, it } from "vitest";

import {
  clampPitchDeg,
  computeBoosterKinematics,
  computeHomeNavigation,
  computeRocketElevationDeg,
  computeRocketTiltDeg,
  enuQuaternionToThree,
  enuToLatLon,
  enuToThreeCoords,
  evaluateBoosterCrash,
  isAtlanticOceanEnu,
  normalizeHeadingDeg,
  predictBallisticArcEnu,
  propagateTwoBodyOrbitThree,
  wrapSignedAngleDeg,
} from "@/lib/avionics";
import { replayRowToTelemetryFrame, type ReplayRow } from "@/lib/contracts";

describe("aerospace avionics coordinate and heading math", () => {
  it("converts World ENU yaw radians to aviation compass headings [0, 360)", () => {
    expect(normalizeHeadingDeg(0)).toBeCloseTo(90, 5);
    expect(normalizeHeadingDeg(Math.PI / 2)).toBeCloseTo(0, 5);
    expect(normalizeHeadingDeg(Math.PI)).toBeCloseTo(270, 5);
    expect(normalizeHeadingDeg(-Math.PI / 2)).toBeCloseTo(180, 5);
  });

  it("wraps signed angular differences into [-180, +180]", () => {
    expect(wrapSignedAngleDeg(0)).toBeCloseTo(0, 5);
    expect(wrapSignedAngleDeg(190)).toBeCloseTo(-170, 5);
    expect(wrapSignedAngleDeg(-190)).toBeCloseTo(170, 5);
  });

  it("computes LZ-1 range, bearing, relative heading, and on-pad tolerance", () => {
    const atPad = computeHomeNavigation(0, 0, 0, 0, 0, 4.5);
    expect(atPad.distanceM).toBe(0);
    expect(atPad.isOverPad).toBe(true);

    const eastOfLz1 = computeHomeNavigation(25, 0, 0, 0, 0, 4.5);
    expect(eastOfLz1.distanceM).toBeCloseTo(25, 5);
    expect(eastOfLz1.bearingDeg).toBeCloseTo(270, 5);
    expect(eastOfLz1.isOverPad).toBe(false);
  });

  it("maps World ENU (x=East, y=North, z=Up) into Three.js Y-up (x, z, -y)", () => {
    expect(enuToThreeCoords(12.5, 4.0, 24.6)).toEqual([12.5, 24.6, -4.0]);
  });

  it("maps ENU unit quaternions (w,x,y,z) into Three.js (x,z,-y,w) without gimbal lock", () => {
    const s = Math.SQRT1_2;
    expect(enuQuaternionToThree(s, 0, -s, 0)).toEqual([0, 0, s, s]);
    expect(enuQuaternionToThree(s, s, 0, 0)).toEqual([s, 0, 0, s]);
  });

  it("clamps PFD pitch angles symmetrically to ±45 degrees by default", () => {
    expect(clampPitchDeg(12.5)).toBe(12.5);
    expect(clampPitchDeg(68)).toBe(45);
    expect(clampPitchDeg(-72)).toBe(-45);
  });

  it("reports +90 deg zenith elevation and 0 deg tilt when rocket stands vertically upright", () => {
    expect(computeRocketElevationDeg(1, 0, 0, 0)).toBeCloseTo(90, 5);
    expect(computeRocketTiltDeg(1, 0, 0, 0)).toBeCloseTo(0, 5);

    const s45 = Math.SQRT1_2;
    expect(computeRocketElevationDeg(s45, 0, s45, 0)).toBeCloseTo(0, 5);
    expect(computeRocketTiltDeg(s45, 0, s45, 0)).toBeCloseTo(90, 5);

    const c15 = Math.cos((15 * Math.PI) / 180);
    const s15 = Math.sin((15 * Math.PI) / 180);
    expect(computeRocketElevationDeg(c15, 0, s15, 0)).toBeCloseTo(60, 4);
    expect(computeRocketTiltDeg(c15, 0, s15, 0)).toBeCloseTo(30, 4);
  });

  it("computes horizontal/vertical speed, TWR, and ballistic time-to-impact", () => {
    const kin = computeBoosterKinematics(3, 4, -12, 20, 670, 34200);
    expect(kin.horizontalSpeedMps).toBeCloseTo(5, 5);
    expect(kin.verticalSpeedMps).toBeCloseTo(-12, 5);
    expect(kin.totalSpeedMps).toBeCloseTo(13, 5);
    expect(kin.twr).toBeCloseTo(670000 / (34200 * 9.80665), 3);
    expect(kin.timeToImpactS).not.toBeNull();
    expect(kin.timeToImpactS!).toBeGreaterThan(1.0);
    expect(kin.timeToImpactS!).toBeLessThan(2.0);

    // Ascending or resting on pad -> no impact countdown
    const climbing = computeBoosterKinematics(0, 0, 5, 10, 400, 34200);
    expect(climbing.timeToImpactS).toBeNull();
  });

  it("projects local ENU offsets into WGS84 Cape Canaveral LZ-1 coordinates", () => {
    const origin = enuToLatLon(0, 0);
    expect(origin.latDeg).toBeCloseTo(28.4857, 5);
    expect(origin.lonDeg).toBeCloseTo(-80.5428, 5);

    // Moving 1000m East and 1000m North increases latitude and moves longitude eastward
    const moved = enuToLatLon(1000, 1000);
    expect(moved.latDeg).toBeGreaterThan(28.494);
    expect(moved.lonDeg).toBeGreaterThan(-80.534);
  });

  it("predicts suborbital ballistic apogee and local ground/ocean impact curve", () => {
    const arc = predictBallisticArcEnu(0, 0, 100, 60, 0, 120, 180);
    expect(arc.pointsEnu.length).toBeGreaterThan(15);
    expect(arc.apogeeAltM).toBeGreaterThan(650);
    expect(arc.apogeeAltM).toBeLessThan(840);
    expect(arc.impactEnu).not.toBeNull();
    expect(arc.impactEnu![0]).toBeGreaterThan(800);
    expect(arc.impactEnu![2]).toBeCloseTo(0.36, 4);
  });

  it("terminates monotonically at sea level 120 km offshore without bouncing or drifting west", () => {
    const arc = predictBallisticArcEnu(120_000, 0, 1160, 12, 0, -140, 200);
    expect(arc.impactEnu).not.toBeNull();
    expect(arc.impactEnu![2]).toBeCloseTo(0.36, 4);
    // Horizontal drift must follow positive vx (+East), never reverse westward due to tangent-plane curvature
    expect(arc.impactEnu![0]).toBeGreaterThan(120_000);
    expect(arc.impactEnu![0]).toBeLessThan(120_250);
    // Every vertex must descend strictly monotonically without any subsurface bounce
    for (let i = 1; i < arc.pointsEnu.length; i++) {
      expect(arc.pointsEnu[i][2]).toBeLessThanOrEqual(arc.pointsEnu[i - 1][2]);
      expect(arc.pointsEnu[i][2]).toBeGreaterThanOrEqual(0.359);
    }
  });

  it("closes a full 360-degree Keplerian ring around spherical Earth at 300 km LEO", () => {
    const altM = 300_000;
    const r = 6_371_000 + altM;
    const vCirc = Math.sqrt(3.986004418e14 / r); // ~7725.8 m/s
    const orb = propagateTwoBodyOrbitThree([0, altM, 0], [vCirc, 0, 0], 180);

    expect(orb.isClosedOrbit).toBe(true);
    expect(orb.impactThree).toBeNull();
    expect(orb.periapsisAltM).toBeCloseTo(altM, -2);
    expect(orb.apoapsisAltM).toBeCloseTo(altM, -2);
    expect(orb.eccentricity).toBeLessThan(1e-4);
    expect(orb.inclinationDeg).toBeCloseTo(28.608, 1);
    expect(orb.orbitalPeriodS).not.toBeNull();
    expect(orb.orbitalPeriodS!).toBeGreaterThan(5400);
    expect(orb.orbitalPeriodS!).toBeLessThan(5460);
    expect(orb.apoapsisThree).not.toBeNull();
    expect(orb.periapsisThree).not.toBeNull();
    expect(orb.pointsThree.length).toBe(181);
    // Final point closes hermetically back onto start point after wrapping 360° around Earth
    const first = orb.pointsThree[0];
    const last = orb.pointsThree[orb.pointsThree.length - 1];
    expect(Math.hypot(last[0] - first[0], last[1] - first[1], last[2] - first[2])).toBeLessThan(1e-3);
    // Opposite side of Earth (~180° around) sits at y ≈ -2*R_E - altM
    const opp = orb.pointsThree[90];
    expect(opp[1]).toBeLessThan(-12_700_000);
  });

  it("truncates suborbital high-altitude Keplerian ellipses cleanly at Earth's surface", () => {
    const orb = propagateTwoBodyOrbitThree([0, 180_000, 0], [3200, 400, 0], 120);
    expect(orb.isClosedOrbit).toBe(false);
    expect(orb.impactThree).not.toBeNull();
    const imp = orb.impactThree!;
    const rImp = Math.hypot(imp[0], imp[1] + 6_371_000, imp[2]);
    expect(rImp).toBeCloseTo(6_371_000, -2);
  });

  it("classifies Cape Canaveral land pads vs Atlantic Ocean coordinates accurately", () => {
    // LZ-1 and Apollo LC-39A are terrestrial land
    expect(isAtlanticOceanEnu(0, 0)).toBe(false);
    expect(isAtlanticOceanEnu(-6020.6, 13665.6)).toBe(false);
    // East of the Cape Canaveral shoreline and offshore ASDS-01 are Atlantic Ocean
    expect(isAtlanticOceanEnu(1500, 0)).toBe(true);
    expect(isAtlanticOceanEnu(120_000, 0, "ASDS-01")).toBe(true);
  });

  it("detects high-speed bounce, nose-first, sideways, and ocean crashes without false positives on soft landings", () => {
    // 1. Nominal upright SOFT_LANDING on LZ-1 -> MUST NOT crash
    const soft = evaluateBoosterCrash({
      simTimeS: 25.0,
      xM: 0,
      yM: 0,
      zM: 24.8,
      aglM: 0.1,
      qw: 1,
      qx: 0,
      qy: 0,
      qz: 0,
      vxMps: 0.2,
      vyMps: 0.1,
      vzMps: -1.1,
      prevVzMps: -1.3,
      recentPeakDownMps: 1.5,
      recentPeakSpeedMps: 1.6,
      landingClassification: "SOFT_LANDING",
    });
    expect(soft.crashed).toBe(false);

    // 2. High-speed slam that bounced 5m up between 20 Hz frames -> MUST crash on land
    const bounce = evaluateBoosterCrash({
      simTimeS: 12.0,
      xM: 50,
      yM: 0,
      zM: 29.5,
      aglM: 4.8,
      qw: 1,
      qx: 0,
      qy: 0,
      qz: 0,
      vxMps: 2.0,
      vyMps: 0,
      vzMps: 12.0, // bounced upward!
      prevVzMps: -42.0,
      recentPeakDownMps: 42.0,
      recentPeakSpeedMps: 44.0,
    });
    expect(bounce.crashed).toBe(true);
    expect(bounce.isWater).toBe(false);

    // 3. Inverted nose-first impact into Atlantic Ocean (CoM still 23 m high!) -> MUST crash + splash
    const noseOcean = evaluateBoosterCrash({
      simTimeS: 18.0,
      xM: 2500,
      yM: 0,
      zM: 23.4,
      aglM: 0.0,
      qw: 0,
      qx: 1,
      qy: 0,
      qz: 0, // 180 deg inverted!
      vxMps: 15,
      vyMps: 0,
      vzMps: -35,
      prevVzMps: -35,
      recentPeakDownMps: 35,
      recentPeakSpeedMps: 38,
    });
    expect(noseOcean.crashed).toBe(true);
    expect(noseOcean.isWater).toBe(true);
    expect(noseOcean.impactBodyOffsetM).toBeGreaterThan(15);

    // 4. Sideways fuselage tip-over onto ground -> MUST crash
    const sideways = evaluateBoosterCrash({
      simTimeS: 20.0,
      xM: 0,
      yM: 0,
      zM: 2.3,
      aglM: 0.0,
      qw: Math.SQRT1_2,
      qx: Math.SQRT1_2,
      qy: 0,
      qz: 0, // 90 deg horizontal!
      vxMps: 1.0,
      vyMps: 0,
      vzMps: -2.0,
      prevVzMps: -3.5,
      recentPeakDownMps: 3.5,
      recentPeakSpeedMps: 4.0,
    });
    expect(sideways.crashed).toBe(true);
    expect(sideways.isWater).toBe(false);
  });
});

describe("replayRowToTelemetryFrame aerospace contract adapter", () => {
  it("converts a flat booster Parquet row into a valid TelemetryFrame with multi-scale fiducials", () => {
    const row: ReplayRow = {
      seq: 12,
      sim_time_s: 3.5,
      wall_time_ms: 1700000000000,
      mode: "TESTBENCH",
      reentry_phase: "LEG_DEPLOY_TERMINAL",
      x: 1.5,
      y: -2.0,
      z: 36.0,
      agl_m: 11.4,
      roll: 0.02,
      pitch: -0.03,
      yaw: 0.2,
      vx: 0.8,
      vy: 0.1,
      vz: -1.5,
      wx: 0,
      wy: 0,
      wz: 0,
      total_mass_kg: 26400,
      propellant_mass_kg: 4200,
      propellant_pct: 87.5,
      thrust_kn: 342,
      throttle: 0.4,
      tvc_pitch_deg: 1.2,
      tvc_yaw_deg: -0.5,
      mach: 0.06,
      dynamic_pressure_kpa: 0.25,
      heat_flux_kwpm2: 0.1,
      plasma_index: 0.0,
      plasma_blackout: false,
      grid_fins_json: "[2.5, -2.5, 1.0, -1.0]",
      legs_state: "LOCKED",
      legs_deploy_progress: 1.0,
      leg_contacts_json: "[false, false, false, false]",
      imu_ax: 0,
      imu_ay: 0,
      imu_az: 12.1,
      imu_gx: 0,
      imu_gy: 0,
      imu_gz: 0,
      radar_alt_m: 15.6,
      radar_alt_valid: true,
      cmd_vx: 0.8,
      cmd_vy: 0.1,
      cmd_vz: -1.5,
      cmd_yaw_rate: 0,
      fts_active: false,
      propulsion_armed: true,
      corridor_clamped: false,
      fiducial_count: 2,
      fiducial_ids_json: "[0, 5]",
    };

    const frame = replayRowToTelemetryFrame("booster_demo_run", row);
    expect(frame.run_id).toBe("booster_demo_run");
    expect(frame.pose.agl_m).toBeCloseTo(11.4, 4);
    expect(frame.propulsion.thrust_kn).toBe(342);
    expect(frame.surfaces.legs_state).toBe("LOCKED");
    expect(frame.surfaces.grid_fins_deg).toEqual([2.5, -2.5, 1.0, -1.0]);
    expect(frame.fiducials.map((f) => `${f.tier}:${f.marker_id}`)).toEqual([
      "MACRO:0",
      "MICRO:5",
    ]);
  });

  it("handles malformed fiducial_ids_json gracefully without throwing", () => {
    const malformed: ReplayRow = {
      seq: 1,
      sim_time_s: 0.1,
      wall_time_ms: 1700000000000,
      mode: "IDLE",
      x: 0,
      y: 0,
      z: 24.68,
      roll: 0,
      pitch: 0,
      yaw: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      wx: 0,
      wy: 0,
      wz: 0,
      imu_ax: 0,
      imu_ay: 0,
      imu_az: 9.81,
      imu_gx: 0,
      imu_gy: 0,
      imu_gz: 0,
      radar_alt_m: 4.2,
      radar_alt_valid: true,
      cmd_vx: 0,
      cmd_vy: 0,
      cmd_vz: 0,
      cmd_yaw_rate: 0,
      fts_active: false,
      corridor_clamped: false,
      fiducial_count: 0,
      fiducial_ids_json: "not-valid-json",
    };

    const frame = replayRowToTelemetryFrame("broken_json", malformed);
    expect(frame.fiducials).toEqual([]);
  });
});
