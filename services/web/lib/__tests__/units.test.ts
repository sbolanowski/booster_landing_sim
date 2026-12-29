import { describe, expect, it } from "vitest";

import {
  formatAltitudeDial,
  formatDistanceParts,
  formatMissionClock,
  formatSpeedDial,
  formatSpeedParts,
  getActiveMerlinEngines,
} from "@/lib/units";

describe("units formatting helpers", () => {
  it("keeps small speeds in m/s and promotes >= 1000 m/s to km/s", () => {
    expect(formatSpeedParts(245.6)).toEqual({ value: "245.6", unit: "m/s", text: "245.6 m/s" });
    expect(formatSpeedParts(-54.2, true)).toEqual({
      value: "-54.2",
      unit: "m/s",
      text: "-54.2 m/s",
    });
    expect(formatSpeedParts(2222.2)).toEqual({
      value: "2.22",
      unit: "km/s",
      text: "2.22 km/s",
    });
    expect(formatSpeedParts(-1350.0, true)).toEqual({
      value: "-1.35",
      unit: "km/s",
      text: "-1.35 km/s",
    });
  });

  it("keeps small distances in m and promotes >= 1000 m to km", () => {
    expect(formatDistanceParts(545.9)).toEqual({ value: "545.9", unit: "m", text: "545.9 m" });
    expect(formatDistanceParts(6400)).toEqual({ value: "6.40", unit: "km", text: "6.40 km" });
    expect(formatDistanceParts(124560)).toEqual({ value: "124.6", unit: "km", text: "124.6 km" });
    expect(formatDistanceParts(-1850)).toEqual({ value: "-1.85", unit: "km", text: "-1.85 km" });
  });

  it("formats SpaceX broadcast dials and HH:MM:SS mission clock cleanly", () => {
    expect(formatSpeedDial(84.2)).toEqual({ value: "84.2", unit: "M/S" });
    expect(formatSpeedDial(485.9)).toEqual({ value: "486", unit: "M/S" });
    expect(formatSpeedDial(2222)).toEqual({ value: "2.22", unit: "KM/S" });
    expect(formatAltitudeDial(42.3)).toEqual({ value: "42.3", unit: "M" });
    expect(formatAltitudeDial(6400)).toEqual({ value: "6.40", unit: "KM" });
    expect(formatAltitudeDial(84320)).toEqual({ value: "84.3", unit: "KM" });
    expect(formatMissionClock(0)).toBe("00:00:00");
    expect(formatMissionClock(459.9)).toBe("00:07:39");
  });

  it("maps thrust regimes to 0, 1, 3, and 9 firing Falcon 9 Merlin engines", () => {
    expect(getActiveMerlinEngines(0, 0, true).activeCount).toBe(0);
    expect(getActiveMerlinEngines(600, 0.7, false).activeCount).toBe(0);

    const one = getActiveMerlinEngines(620, 0.72, true);
    expect(one.activeCount).toBe(1);
    expect(one.centerLit).toBe(true);
    expect(one.outerLit.filter(Boolean)).toHaveLength(0);

    const three = getActiveMerlinEngines(3108, 3.4, true);
    expect(three.activeCount).toBe(3);
    expect(three.centerLit).toBe(true);
    expect(three.outerLit.filter(Boolean)).toHaveLength(2);

    const nine = getActiveMerlinEngines(7600, 1.0, true);
    expect(nine.activeCount).toBe(9);
    expect(nine.centerLit).toBe(true);
    expect(nine.outerLit.filter(Boolean)).toHaveLength(8);
  });
});
