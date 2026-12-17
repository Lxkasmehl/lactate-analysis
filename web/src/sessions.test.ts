import { describe, expect, it } from "vitest";
import { formatTime, parseTime } from "./format";
import { applyQuick, emptyForm, formFromRecord, loggedEarlier, quickMainLabel, quickText, recordFromForm, rowsFromWorkout, type SessionRecord } from "./sessions";

describe("times", () => {
  it("parses and formats", () => {
    expect(parseTime("3:27")).toBe(207);
    expect(parseTime("1:02:03")).toBe(3723);
    expect(parseTime("77,5")).toBe(77.5);
    expect(parseTime("abc")).toBeNull();
    expect(formatTime(77.5)).toBe("1:17.5");
    expect(formatTime(3723)).toBe("1:02:03");
  });
});

describe("session form", () => {
  it("builds reps from a workout and a record from the form", () => {
    const f = emptyForm(new Date("2026-12-16T08:00:00"));
    f.reps = rowsFromWorkout("2x1000m/60s + 1x5min/90s", "Jog");
    expect(f.reps.map((r) => [r.number, r.distance, r.time, r.rest])).toEqual([["1", "1000", "", "60"], ["2", "1000", "", "60"], ["3", "", "5:00", "90"]]);
    f.reps[0].time = "3:20"; f.reps[1].time = "3:18"; f.reps[1].lactate = "2,1";
    const result = recordFromForm(f);
    expect("record" in result).toBe(true);
    if (!("record" in result)) return;
    expect(result.record.measurements).toEqual([{ after_rep: 2, mmol: 2.1, workout_type: null, prev_avg_pace_s: null, prev_fastest_pace_s: null, prev_slowest_pace_s: null }]);
    expect(result.record.reps[1]).toMatchObject({ number: 2, distance_m: 1000, duration_s: 198, rest_s: 60, rest_type: "Jog" });
    expect(result.record.period).toBe("AM");
  });

  it("explains what is missing", () => {
    const f = emptyForm();
    f.reps = rowsFromWorkout("1x1000m/60s", "Stand");
    f.reps[0].lactate = "2.0";
    expect(recordFromForm(f)).toEqual({ problems: ["Rep 1: lactate was measured, so the rep needs a distance and a time."] });
    f.reps[0].lactate = "";
    expect(recordFromForm(f)).toEqual({ problems: ["Enter at least one lactate value."] });
  });

  it("keeps the stored summary of imported sessions", () => {
    const s: SessionRecord = { date: "2025-05-01", period: "PM", workout_type: "Long Reps", is_race: false, earlier_hard_session: null,
      surface: "Track", temperature_c: 10,
      humidity_pct: null, shoe: "Racer", strava_activity_id: "1", notes: "",
      reps: [{ number: 4, distance_m: 1600, duration_s: 320, rest_s: 60, rest_type: "Stand", heart_rate: 170, incline_pct: null, surface: null }],
      measurements: [{ after_rep: 4, mmol: 2.3, workout_type: null, prev_avg_pace_s: 201, prev_fastest_pace_s: 199, prev_slowest_pace_s: 203 }] };
    const result = recordFromForm(formFromRecord(s));
    expect("record" in result && result.record.measurements[0].prev_avg_pace_s).toBe(201);
    expect("record" in result && result.record.reps[0].duration_s).toBe(320);
    expect("record" in result && result.record.workout_type).toBe("Long Reps"); // older label kept
  });

  it("race flag and earlier session", () => {
    const old: SessionRecord = { date: "2025-05-01", period: "PM", workout_type: "Race", is_race: true, earlier_hard_session: null,
      surface: "Track", temperature_c: 10, humidity_pct: null, shoe: null, strava_activity_id: null, notes: "",
      reps: [{ number: 1, distance_m: 5000, duration_s: 960, rest_s: null, rest_type: null, heart_rate: null, incline_pct: null, surface: null }],
      measurements: [{ after_rep: 1, mmol: 9, workout_type: null, prev_avg_pace_s: null, prev_fastest_pace_s: null, prev_slowest_pace_s: null }] };
    const f = formFromRecord(old);
    f.isRace = false;
    const r = recordFromForm(f);
    expect("record" in r && [r.record.is_race, r.record.workout_type]).toEqual([false, null]);
    const am = { ...old, id: "a", period: "AM" as const };
    expect(loggedEarlier([am], "2025-05-01", "PM")).toBe(true);
    expect(loggedEarlier([am], "2025-05-01", "AM")).toBe(false);
    expect(loggedEarlier([am], "2025-05-01", "PM", "a")).toBe(false);
  });
});

describe("quick entry", () => {
  it("fills times, distances, heart rate and lactate in rep order", () => {
    let reps = rowsFromWorkout("3x1000m/60s + 2x5min/60s", "Jog");
    expect(quickMainLabel(reps)).toBe("Times, or distance (m) for timed reps");
    reps = applyQuick(reps, "main", "3:20 3:19;3:17  1480 1495");
    expect(reps.map((r) => [r.time, r.distance])).toEqual([["3:20", "1000"], ["3:19", "1000"], ["3:17", "1000"], ["5:00", "1480"], ["5:00", "1495"]]);
    reps = applyQuick(reps, "lactate", "- 1,8 - - 2,3");
    expect(reps.map((r) => r.lactate)).toEqual(["", "1,8", "", "", "2,3"]);
    expect(quickText(reps, "lactate")).toBe("- 1,8 - - 2,3");
    expect(quickText(reps, "main")).toBe("3:20 3:19 3:17 1480 1495");
    // fewer values than reps: the rest stays empty
    reps = applyQuick(reps, "hr", "160 165");
    expect(reps.map((r) => r.hr)).toEqual(["160", "165", "", "", ""]);
    expect(quickText(reps, "hr")).toBe("160 165");
    expect(quickMainLabel(rowsFromWorkout("3x10min/60s", "Jog"))).toBe("Distances (m)");
  });
});
