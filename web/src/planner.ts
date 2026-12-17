// Workout planner: runs in the browser on posterior draws exported by the model.
// Every number is the median (and 80% range) over those draws. Same math as the
// engine's former templates/interactive.js.
import { quantile } from "./format";
import type { HeartRatePlanner, Planner } from "./types";

export interface PlannedRep { timeS?: number; distM?: number; rest: number }

const SEGMENT = /^(\d+)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(m|km|mi|mile|miles|min|mins|s|sec)?\s*(?:\/\s*(\d+(?:[.,]\d+)?)\s*(s|sec|min|mins)?)?$/i;

/** "3x10min/60s", "5 x 1000m / 1min", "4x1600m/60s + 4x400m/30s", "2x3km/90s" */
export function parseWorkout(text: string): PlannedRep[] {
  const reps: PlannedRep[] = [];
  for (const raw of text.split("+")) {
    const seg = raw.trim();
    if (!seg) continue;
    const m = seg.match(SEGMENT);
    if (!m) throw new Error(`Couldn't read "${seg}". Use e.g. 3x10min/60s or 5x1000m/60s.`);
    const n = parseInt(m[1], 10);
    const value = parseFloat(m[2].replace(",", "."));
    const unit = (m[3] || "m").toLowerCase();
    let rest = m[4] ? parseFloat(m[4].replace(",", ".")) : 60;
    if (m[5] && m[5].toLowerCase().startsWith("min")) rest *= 60;
    for (let i = 0; i < n; i++) {
      if (unit.startsWith("min")) reps.push({ timeS: value * 60, rest });
      else if (unit === "s" || unit === "sec") reps.push({ timeS: value, rest });
      else if (unit === "km") reps.push({ distM: value * 1000, rest });
      else if (unit.startsWith("mi")) reps.push({ distM: value * 1609.34, rest });
      else reps.push({ distM: value, rest });
    }
  }
  if (!reps.length) throw new Error("Describe at least one rep, e.g. 3x10min/60s.");
  if (reps.length > 60) throw new Error("That's more than 60 reps; split it up.");
  return reps;
}

export type Environment = "Track" | "Indoor track" | "Treadmill" | "Road" | "Grass / XC";
export const ENVIRONMENTS: Environment[] = ["Track", "Indoor track", "Treadmill", "Road", "Grass / XC"];

export interface PlanOptions {
  workout: string; lactate: number; env: Environment; incline: number; temperature: number;
  humidity: number | null; jogRest: boolean; secondSession: boolean; shoe: string;
  /** Afternoon or evening instead of morning; a second session of the day is always in the afternoon. */
  afternoon?: boolean;
  /** "even": every rep aims at the target. "build": the first rep starts safely below it, the last one reaches it. */
  pacing?: Pacing;
  /** s/km slower than the trend: estimated fitness lost around a break (not yet back through workouts). */
  offsetS?: number;
}
export type Pacing = "even" | "build";
export interface Range { med: number; lo: number; hi: number }
export interface PlanRow {
  rep: PlannedRep;
  /** Pace that gives the target lactate at this rep (80% range). */
  pace: Range;
  /** The pace to run: the median of `pace` when even, a build from its slow edge when building. */
  planned: number;
  /** Lactate expected after this rep at the planned pace (80% range over the model's uncertainty). */
  lactate: Range;
  time: number;
  hr: Range | null;
}

const range = (values: number[]): Range => ({ med: quantile(values, 0.5), lo: quantile(values, 0.1), hi: quantile(values, 0.9) });

/** Per model draw: the pace that gives the target lactate at each rep (even pacing), and each draw's lactate curve. */
export interface PlanDraws {
  reps: PlannedRep[];
  perRep: { pace: number[]; hr: number[]; time: number[] }[];
  curve: { b: number; steep: number }[];
}

/** Lactate a draw expects at `pace` when `even` is its pace for the target `lactate` (along that draw's curve). */
export const lactateAt = (curve: { b: number; steep: number }, lactate: number, even: number, pace: number) =>
  curve.b + (lactate - curve.b) * Math.exp(curve.steep * (even - pace));

export function planDraws(P: Planner, HR: HeartRatePlanner | null, opts: PlanOptions): PlanDraws {
  const reps = parseWorkout(opts.workout);
  const K = Object.fromEntries(P.factor_keys.map((k, i) => [k, i])) as Record<string, number>;
  const ST = P.standard;
  const perRep = reps.map(() => ({ pace: [] as number[], hr: [] as number[], time: [] as number[] }));
  const curve: { b: number; steep: number }[] = [];
  const indoor = opts.env === "Treadmill" || opts.env === "Indoor track";
  const treadmill = opts.env === "Treadmill";
  const shoeIdx = opts.shoe === "" ? -1 : P.shoe_names.indexOf(opts.shoe);
  const cost = (c: number[], key: string) => (key in K ? c[K[key]] : 0);

  for (let d = 0; d < P.steepness.length; d++) {
    const c = P.cost[d];
    const b = P.baseline[d];
    curve.push({ b, steep: P.steepness[d] });
    const level = Math.log((opts.lactate - b) / (P.reference_lactate - b));
    const base = P.fitness_now[d] - level / P.steepness[d] + (opts.offsetS ?? 0);
    // Lactate over a session at constant pace, per 10 min of reps: the average at
    // the reference level plus how it changes with the target level.
    const driftPer10 = cost(c, "accumulated_work") + (P.drift_vs_level[d] * level) / P.steepness[d];
    const shoe = shoeIdx >= 0 ? P.shoe_effects[d][shoeIdx] : 0;
    const fixed =
      cost(c, "indoor") * (indoor ? 1 : 0) +
      cost(c, "treadmill") * (treadmill ? 1 : 0) +
      cost(c, "road") * (opts.env === "Road" ? 1 : 0) +
      cost(c, "offroad") * (opts.env === "Grass / XC" ? 1 : 0) +
      cost(c, "incline") * (treadmill ? opts.incline : 0) +
      cost(c, "heat") * (indoor ? 0 : Math.max(opts.temperature - ST.temperature_c, 0)) +
      cost(c, "humidity") * (indoor || opts.humidity == null ? 0 : Math.max(opts.humidity - ST.humidity_pct, 0) / 10) +
      cost(c, "jog_rest") * (opts.jogRest ? 1 : 0) +
      cost(c, "afternoon") * (opts.afternoon || opts.secondSession ? 1 : 0) +
      cost(c, "second_session") * (opts.secondSession ? 1 : 0) +
      shoe;
    let workDoneS = 0;
    reps.forEach((rep, j) => {
      let pace = base + fixed;
      let t = rep.timeS ?? ((rep.distM as number) * pace) / 1000;
      // Rep duration depends on pace for distance reps: a few fixed-point
      // iterations converge (the effect is logarithmic in duration).
      for (let it = 0; it < 4; it++) {
        const restFrac = rep.rest / (t + rep.rest);
        const accumulated = (workDoneS + t) / 60;
        pace =
          base + fixed +
          cost(c, "rep_duration") * Math.log2(t / ST.rep_time_s) +
          cost(c, "rest_fraction") * (restFrac - ST.rest_fraction) * 10 +
          (driftPer10 * (accumulated - ST.accumulated_work_min)) / 10;
        if (rep.timeS == null) t = ((rep.distM as number) * pace) / 1000;
      }
      workDoneS += t;
      perRep[j].pace.push(pace);
      perRep[j].time.push(t);
      if (HR) {
        const h = d % HR.hr_at_2_now.length;
        perRep[j].hr.push(
          HR.hr_at_2_now[h] +
            HR.bpm_per_log_lactate[h] * Math.log(opts.lactate / P.reference_lactate) +
            HR.rep_duration[h] * Math.log2(t / ST.rep_time_s) +
            HR.heat[h] * (indoor ? 0 : Math.max(opts.temperature - ST.temperature_c, 0)) +
            HR.treadmill[h] * (treadmill ? 1 : 0) +
            HR.indoor[h] * (indoor ? 1 : 0),
        );
      }
    });
  }
  return { reps, perRep, curve };
}

export function plan(P: Planner, HR: HeartRatePlanner | null, opts: PlanOptions): PlanRow[] {
  const { reps, perRep, curve } = planDraws(P, HR, opts);
  const paces = perRep.map((r) => range(r.pace));
  const n = reps.length;
  return reps.map((rep, j) => {
    const p = paces[j];
    // Build: the first rep at the slow edge (about 90% sure to stay under the target), then evenly to the median.
    const f = opts.pacing === "build" && n > 1 ? 1 - j / (n - 1) : 0;
    const planned = p.med + f * (p.hi - p.med);
    // In each draw the target is hit at that draw's pace; a slower pace lowers lactate along that draw's curve.
    const perDraw = perRep[j].pace.map((even, d) => lactateAt(curve[d], opts.lactate, even, planned));
    const time = rep.timeS ?? ((rep.distM as number) * planned) / 1000;
    // Heart rate follows the lactate actually expected, so a slower first rep also gets a lower guide.
    const hr = HR && (f === 0 ? range(perRep[j].hr) : range(perRep[j].hr.map((h, d) =>
      h + HR.bpm_per_log_lactate[d % HR.hr_at_2_now.length] * Math.log(perDraw[d] / opts.lactate))));
    return { rep, pace: p, planned, lactate: range(perDraw), time, hr };
  });
}

/** Treadmill incline that offsets the indoor + treadmill effect, by the athlete's own data. */
export function outdoorEquivalentIncline(P: Planner): number {
  const K = Object.fromEntries(P.factor_keys.map((k, i) => [k, i])) as Record<string, number>;
  return quantile(P.cost.map((c) => -(c[K.indoor] + c[K.treadmill]) / c[K.incline]), 0.5);
}
