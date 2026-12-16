import { describe, expect, it } from "vitest";
import { parseWorkout, plan, type PlanOptions } from "./planner";
import type { Planner } from "./types";

const keys = ["rep_duration", "rest_fraction", "accumulated_work", "indoor", "treadmill", "road", "offroad", "incline",
  "heat", "humidity", "jog_rest", "second_session"];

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
});
