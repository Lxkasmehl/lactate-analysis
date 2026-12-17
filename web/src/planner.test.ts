import { describe, expect, it } from "vitest";
import { parseWorkout, plan, type PlanOptions } from "./planner";
import type { Planner } from "./types";

const keys = ["rep_duration", "rest_fraction", "accumulated_work", "indoor", "treadmill", "road", "offroad", "incline",
  "heat", "humidity", "jog_rest", "afternoon", "second_session"];

function planner(overrides: Partial<Record<string, number>> = {}): Planner {
  const cost = keys.map((k) => overrides[k] ?? 0);
  return {
    fitness_now: [200, 200], steepness: [0.06, 0.06], baseline: [1, 1], factor_keys: keys, cost: [cost, cost],
    drift_vs_level: [0, 0], shoe_names: ["Racer"], shoe_effects: [[-2], [-2]], reference_lactate: 2,
    standard: { temperature_c: 15, humidity_pct: 50, rep_time_s: 300, rest_fraction: 1 / 6, accumulated_work_min: 15 },
  };
}
const opts: PlanOptions = { workout: "3x5min/60s", lactate: 2, env: "Track", incline: 0, temperature: 15, humidity: null,
  jogRest: false, secondSession: false, shoe: "" };

describe("parseWorkout", () => {
  it("reads mixed structures", () => {
    const reps = parseWorkout("2x1km/90s + 3 x 400m / 1min + 1x10min");
    expect(reps).toEqual([
      { distM: 1000, rest: 90 }, { distM: 1000, rest: 90 },
      { distM: 400, rest: 60 }, { distM: 400, rest: 60 }, { distM: 400, rest: 60 },
      { timeS: 600, rest: 60 },
    ]);
  });
  it("rejects garbage", () => {
    expect(() => parseWorkout("fast stuff")).toThrow(/Couldn't read/);
  });
});

describe("plan", () => {
  it("gives the trend pace under standard conditions", () => {
    const rows = plan(planner(), null, opts);
    expect(rows).toHaveLength(3);
    rows.forEach((r) => expect(r.pace.med).toBeCloseTo(200, 6));
  });
  it("a higher target lactate is faster, along the curve", () => {
    const [row] = plan(planner(), null, { ...opts, workout: "1x5min/60s", lactate: 3 });
    expect(row.pace.med).toBeCloseTo(200 - Math.log(2) / 0.06, 6);
  });
  it("adds heat and shoe effects", () => {
    const [row] = plan(planner({ heat: 0.5 }), null, { ...opts, workout: "1x5min/60s", temperature: 25, shoe: "Racer" });
    expect(row.pace.med).toBeCloseTo(200 + 5 - 2, 6);
  });
  it("later reps slow down with positive drift", () => {
    const rows = plan(planner({ accumulated_work: 3 }), null, { ...opts, workout: "4x5min/60s" });
    expect(rows[3].pace.med).toBeGreaterThan(rows[0].pace.med);
  });
  it("expects the target lactate when running the median pace evenly", () => {
    const rows = plan(planner(), null, opts);
    for (const r of rows) {
      expect(r.planned).toBeCloseTo(r.pace.med, 6);
      expect(r.lactate.med).toBeCloseTo(2, 6);
    }
  });
  it("builds from the slow edge to the target", () => {
    const uncertain = { ...planner(), fitness_now: [195, 198, 200, 202, 205] , steepness: [0.06, 0.06, 0.06, 0.06, 0.06],
      baseline: [1, 1, 1, 1, 1], drift_vs_level: [0, 0, 0, 0, 0], cost: Array(5).fill(keys.map(() => 0)),
      shoe_effects: Array(5).fill([-2]) };
    const rows = plan(uncertain, null, { ...opts, workout: "3x10min/60s", pacing: "build" });
    expect(rows[0].planned).toBeCloseTo(rows[0].pace.hi, 6);
    expect(rows[0].planned).toBeGreaterThan(rows[1].planned);
    expect(rows[1].planned).toBeGreaterThan(rows[2].planned);
    expect(rows[2].planned).toBeCloseTo(rows[2].pace.med, 6);
    expect(rows[0].lactate.med).toBeLessThan(2);
    expect(rows[2].lactate.med).toBeCloseTo(2, 6);
  });
});

describe("correction since the last measurement", () => {
  it("shifts every rep by the offset", () => {
    const without = plan(planner(), null, { ...opts, pacing: "even" });
    const slower = plan(planner(), null, { ...opts, pacing: "even", offsetS: 5 });
    slower.forEach((r, i) => expect(r.pace.med).toBeCloseTo(without[i].pace.med + 5, 0));
  });
});

describe("time of day", () => {
  it("adds the afternoon effect, and a second session is always in the afternoon", () => {
    const P = planner({ afternoon: 3, second_session: -4 });
    const even = { ...opts, pacing: "even" as const };
    const morning = plan(P, null, even)[0].pace.med;
    expect(plan(P, null, { ...even, afternoon: true })[0].pace.med).toBeCloseTo(morning + 3, 1);
    expect(plan(P, null, { ...even, secondSession: true })[0].pace.med).toBeCloseTo(morning + 3 - 4, 1);
  });
});
