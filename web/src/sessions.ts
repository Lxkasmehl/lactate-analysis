// Training sessions as the API stores them, and the form's working copy.
import { formatTime, parseTime } from "./format";
import { parseWorkout } from "./planner";

export const SURFACES = ["Track", "Indoor Track", "Treadmill", "Road", "XC", "Grass", "Trail", "Dirtroad"];
export const REST_TYPES = ["Stand", "Jog", "Float"];

export interface RepRecord {
  number: number; distance_m: number | null; duration_s: number | null; rest_s: number | null; rest_type: string | null;
  heart_rate: number | null; incline_pct: number | null; surface: string | null;
}
export interface MeasurementRecord {
  after_rep: number; mmol: number; workout_type: string | null;
  prev_avg_pace_s: number | null; prev_fastest_pace_s: number | null; prev_slowest_pace_s: number | null;
}
export interface SessionRecord {
  id?: string; date: string; period: "AM" | "PM"; surface: string | null;
  /** Only older data and the bot; the app names a session by its reps (label). */
  workout_type: string | null;
  is_race: boolean;
  /** Hard session earlier that day: null = from the logged sessions. */
  earlier_hard_session: boolean | null;
  /** From the API: "4×1600 m / 60 s", or the logged type for older data. */
  label?: string | null;
  temperature_c: number | null; humidity_pct: number | null; shoe: string | null; strava_activity_id: string | null;
  notes: string; source?: string; reps: RepRecord[]; measurements: MeasurementRecord[];
}

export interface RepRow {
  key: number; number: string; distance: string; time: string; rest: string; restType: string; hr: string; lactate: string;
  /** Rep given by its duration in the workout ("3x10min"): what the watch adds is the distance, not the time. */
  timed?: boolean;
}
export interface FormState {
  date: string; period: "AM" | "PM"; surface: string; temperature: string; humidity: string;
  /** Kept as it was for older sessions; new ones have none. */
  workoutType: string;
  isRace: boolean;
  /** null = decided from the sessions logged that day. */
  earlier: boolean | null;
  incline: string; shoe: string; strava: string; notes: string; reps: RepRow[];
  /** Kept from imported data: summary of the reps before a measurement when they aren't all stored. */
  prev: Record<number, Pick<MeasurementRecord, "prev_avg_pace_s" | "prev_fastest_pace_s" | "prev_slowest_pace_s" | "workout_type">>;
}

let nextKey = 1;
const str = (v: number | null | undefined) => (v == null ? "" : String(v));

export function emptyRow(number: number, restType = "Stand"): RepRow {
  return { key: nextKey++, number: String(number), distance: "", time: "", rest: "", restType, hr: "", lactate: "" };
}

export function emptyForm(today = new Date()): FormState {
  return { date: today.toISOString().slice(0, 10), period: today.getHours() < 12 ? "AM" : "PM", workoutType: "", isRace: false, earlier: null,
    surface: "Track", temperature: "", humidity: "", incline: "", shoe: "", strava: "", notes: "", reps: [], prev: {} };
}

export function formFromRecord(s: SessionRecord): FormState {
  const mmol = Object.fromEntries(s.measurements.map((m) => [m.after_rep, m.mmol]));
  return {
    date: s.date, period: s.period, workoutType: s.workout_type ?? "", isRace: s.is_race, earlier: s.earlier_hard_session,
    surface: s.surface ?? s.reps.find((r) => r.surface)?.surface ?? "",
    temperature: str(s.temperature_c), humidity: str(s.humidity_pct), incline: str(s.reps.find((r) => r.incline_pct != null)?.incline_pct),
    shoe: s.shoe ?? "", strava: s.strava_activity_id ?? "", notes: s.notes,
    reps: s.reps.map((r) => ({ key: nextKey++, number: String(r.number), distance: str(r.distance_m), time: formatTime(r.duration_s),
      rest: str(r.rest_s), restType: r.rest_type ?? "Stand", hr: str(r.heart_rate), lactate: str(mmol[r.number]) })),
    prev: Object.fromEntries(s.measurements.map((m) => [m.after_rep, { prev_avg_pace_s: m.prev_avg_pace_s,
      prev_fastest_pace_s: m.prev_fastest_pace_s, prev_slowest_pace_s: m.prev_slowest_pace_s, workout_type: m.workout_type }])),
  };
}

/** Rep rows from a workout text like "4x1600m/60s + 4x400m/30s"; time-based reps get their duration. */
export function rowsFromWorkout(text: string, restType: string): RepRow[] {
  return parseWorkout(text).map((rep, i) => ({
    ...emptyRow(i + 1, restType),
    distance: rep.distM ? String(Math.round(rep.distM)) : "",
    time: rep.timeS ? formatTime(rep.timeS) : "",
    rest: String(rep.rest),
    timed: !rep.distM && !!rep.timeS,
  }));
}

/**
 * Quick entry: one line per value, in rep order ("3:20 3:19 3:17"), instead of a field per rep. Values are separated
 * by spaces or semicolons (a comma stays a decimal comma, "2,1"); "-" skips a rep, e.g. lactate only after some reps.
 */
export type QuickKind = "main" | "hr" | "lactate";
const SKIP = new Set(["-", "–", "x", "_"]);

/** The value a rep takes from the "main" line: the time, or the distance for a rep given by its duration. */
const mainField = (r: RepRow): "time" | "distance" => (r.timed ? "distance" : "time");
const field = (r: RepRow, kind: QuickKind): "time" | "distance" | "hr" | "lactate" => (kind === "main" ? mainField(r) : kind);

export function quickText(reps: RepRow[], kind: QuickKind): string {
  const values = reps.map((r) => r[field(r, kind)].trim() || "-");
  while (values.length && values[values.length - 1] === "-") values.pop();
  return values.join(" ");
}

export function applyQuick(reps: RepRow[], kind: QuickKind, text: string): RepRow[] {
  const tokens = text.split(/[\s;]+/).filter(Boolean);
  return reps.map((r, i) => {
    const t = tokens[i];
    return { ...r, [field(r, kind)]: t === undefined || SKIP.has(t) ? "" : t };
  });
}

/** Label of the "main" line for these reps. */
export function quickMainLabel(reps: RepRow[]): string {
  const timed = reps.filter((r) => r.timed).length;
  return timed === 0 ? "Times" : timed === reps.length ? "Distances (m)" : "Times, or distance (m) for timed reps";
}

const num = (v: string) => {
  const n = parseFloat(v.replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

/** The request body, or a list of problems the athlete can fix. */
export function recordFromForm(f: FormState): { record: SessionRecord } | { problems: string[] } {
  const problems: string[] = [];
  const treadmill = f.surface === "Treadmill";
  const reps: RepRecord[] = [];
  const measurements: MeasurementRecord[] = [];
  for (const [i, r] of f.reps.entries()) {
    const number = parseInt(r.number, 10);
    const label = `Rep ${r.number || i + 1}`;
    if (!Number.isInteger(number) || number < 1) { problems.push(`${label}: the number must be 1 or more.`); continue; }
    const duration = r.time.trim() ? parseTime(r.time) : null;
    if (r.time.trim() && duration == null) problems.push(`${label}: can't read the time "${r.time}" (use m:ss).`);
    const distance = num(r.distance);
    reps.push({ number, distance_m: distance, duration_s: duration, rest_s: num(r.rest), rest_type: r.restType || null,
      heart_rate: num(r.hr), incline_pct: treadmill ? num(f.incline) ?? 0 : null, surface: null });
    if (r.lactate.trim()) {
      const mmol = num(r.lactate);
      if (mmol == null || mmol <= 0 || mmol > 30) problems.push(`${label}: lactate must be a number in mmol/L.`);
      else if (distance == null || duration == null) problems.push(`${label}: lactate was measured, so the rep needs a distance and a time.`);
      else {
        const kept = f.prev[number];
        measurements.push({ after_rep: number, mmol, workout_type: kept?.workout_type ?? null,
          prev_avg_pace_s: kept?.prev_avg_pace_s ?? null, prev_fastest_pace_s: kept?.prev_fastest_pace_s ?? null,
          prev_slowest_pace_s: kept?.prev_slowest_pace_s ?? null });
      }
    }
  }
  const numbers = reps.map((r) => r.number);
  if (new Set(numbers).size !== numbers.length) problems.push("Each rep number may appear only once.");
  if (!measurements.length && !problems.length) problems.push("Enter at least one lactate value.");
  if (!f.date) problems.push("Pick a date.");
  if (problems.length) return { problems };
  return {
    record: {
      date: f.date, period: f.period, surface: f.surface || null, is_race: f.isRace, earlier_hard_session: f.earlier,
      // An old "Race" type would turn the flag back on.
      workout_type: (f.workoutType === "Race" && !f.isRace ? "" : f.workoutType) || null,
      temperature_c: treadmill ? null : num(f.temperature), humidity_pct: treadmill ? null : num(f.humidity),
      shoe: f.shoe.trim() || null, strava_activity_id: f.strava.trim() || null, notes: f.notes, reps, measurements,
    },
  };
}

/** Whether a session counts as the second of the day from what is logged (as the model does): another session on
 * the same date earlier (AM before PM). */
export function loggedEarlier(sessions: SessionRecord[] | undefined, date: string, period: "AM" | "PM", ownId?: string | null): boolean {
  return period === "PM" && !!sessions?.some((s) => s.date === date && s.period === "AM" && s.id !== ownId);
}
