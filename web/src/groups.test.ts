import { describe, expect, it } from "vitest";
import { makeGroups } from "./groups";
import type { PlanOptions } from "./planner";
import type { Planner } from "./types";

const keys = ["rep_duration", "rest_fraction", "accumulated_work", "indoor", "treadmill", "road", "offroad", "incline",
  "heat", "humidity", "jog_rest", "second_session"];

function athlete(id: string, fitness: number, steep = 0.06) {
  const cost = keys.map(() => 0);
  const planner: Planner = {
    fitness_now: [fitness, fitness + 2, fitness - 2], steepness: [steep, steep, steep], baseline: [1, 1, 1], factor_keys: keys,
    cost: [cost, cost, cost], drift_vs_level: [0, 0, 0], shoe_names: [], shoe_effects: [[], [], []], reference_lactate: 2,
    standard: { temperature_c: 15, humidity_pct: 50, rep_time_s: 300, rest_fraction: 1 / 6, accumulated_work_min: 15 },
  };
  return { id, name: id, planner };
}
const opts: PlanOptions = { workout: "5x1000m/60s", lactate: 2, env: "Track", incline: 0, temperature: 15, humidity: null,
  jogRest: false, secondSession: false, shoe: "" };

describe("makeGroups", () => {
  const team = [athlete("a", 205), athlete("b", 207), athlete("c", 230), athlete("d", 232), athlete("e", 260)];

  it("puts similar athletes together and keeps everyone near the target", () => {
    const r = makeGroups(team, opts, 0.3);
    expect(r.groups.map((g) => g.members.map((m) => m.id))).toEqual([["a", "b"], ["c", "d"], ["e"]]);
    for (const g of r.groups) {
      expect(g.worst).toBeLessThanOrEqual(0.3);
      for (const m of g.members) expect(Math.abs(m.peak.med - 2)).toBeLessThanOrEqual(0.3 + 1e-6);
    }
    // The shared pace sits between the two members' own paces.
    const [ab] = r.groups;
    expect(ab.avgPace).toBeGreaterThan(205);
    expect(ab.avgPace).toBeLessThan(207);
  });

  it("a break correction slows that athlete's own pace and moves them to the slower group", () => {
    const alone = makeGroups([athlete("a", 205)], opts, 0.3).groups[0];
    const slowed = makeGroups([{ ...athlete("a", 205), offsetS: 8 }], opts, 0.3).groups[0];
    expect(slowed.avgPace - alone.avgPace).toBeCloseTo(8, 0);
    const r = makeGroups([...team.slice(0, 4), { ...athlete("x", 205), offsetS: 25 }], opts, 0.3);
    expect(r.groups.find((g) => g.members.some((m) => m.id === "x"))!.members.map((m) => m.id).sort()).toEqual(["c", "d", "x"]);
  });

  it("a looser tolerance gives fewer groups", () => {
    expect(makeGroups(team, opts, 3).groups.length).toBeLessThan(3);
  });

  it("can make exactly k groups", () => {
    const r = makeGroups(team, opts, 0.3, 2);
    expect(r.groups).toHaveLength(2);
    expect(r.groups.flatMap((g) => g.members.map((m) => m.id)).sort()).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("someone alone runs their own pace", () => {
    const r = makeGroups([athlete("solo", 220)], opts, 0.3);
    expect(r.groups[0].members[0].peak.med).toBeCloseTo(2, 1);
    expect(r.groups[0].avgPace).toBeCloseTo(220, 0);
  });
});
