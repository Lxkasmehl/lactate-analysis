import pandas as pd
import pytest

from lactate_analysis import records


def _session(**overrides):
    base = {
        "date": "2026-03-01", "period": "AM", "workout_type": "Long Reps", "surface": "Track",
        "temperature_c": 8.0, "humidity_pct": 70.0, "shoe": "Racer", "strava_activity_id": "123",
        "reps": [
            {"number": 1, "distance_m": 1000, "duration_s": 200, "rest_s": 60, "rest_type": "Stand"},
            {"number": 2, "distance_m": 1000, "duration_s": 210, "rest_s": 60, "rest_type": "Stand"},
            {"number": 3, "distance_m": 1000, "duration_s": 190, "rest_s": 60, "rest_type": "Stand", "heart_rate": 170},
        ],
        "measurements": [{"after_rep": 3, "mmol": 2.1}],
    }
    base.update(overrides)
    return base


def test_frame_computes_previous_paces_from_all_reps():
    df = records.frame_from_sessions([_session()])
    assert len(df) == 1
    row = df.iloc[0]
    assert row["rep_number"] == 3 and row["rep_time_s"] == 190 and row["heart_rate"] == 170
    assert row["prev_avg_pace_s"] == pytest.approx(205)
    assert row["prev_fastest_pace_s"] == pytest.approx(200)
    assert row["prev_slowest_pace_s"] == pytest.approx(210)
    assert row["shoes"] == "Racer" and row["surface"] == "Track" and row["strava_id"] == 123


def test_stored_summary_used_when_reps_missing():
    s = _session(reps=[{"number": 3, "distance_m": 1000, "duration_s": 190}],
                 measurements=[{"after_rep": 3, "mmol": 2.1, "prev_avg_pace_s": 207.0}])
    row = records.frame_from_sessions([s]).iloc[0]
    assert row["prev_avg_pace_s"] == 207.0
    assert pd.isna(row["prev_fastest_pace_s"])


def test_round_trip_through_records():
    s = _session(measurements=[{"after_rep": 1, "mmol": 1.5}, {"after_rep": 3, "mmol": 2.1}])
    df = records.frame_from_sessions([s])
    back = records.sessions_from_frame(df)
    assert len(back) == 1
    assert [m["after_rep"] for m in back[0]["measurements"]] == [1, 3]
    again = records.frame_from_sessions(back)
    # The frame keeps only measured reps, so the structure of the whole workout can't survive the trip.
    pd.testing.assert_frame_equal(df.drop(columns=["source_row", "structure"]), again.drop(columns=["source_row", "structure"]))


def _reps(*specs):
    """(distance_m, duration_s, rest_s) per rep."""
    return [{"number": i + 1, "distance_m": d, "duration_s": t, "rest_s": r} for i, (d, t, r) in enumerate(specs)]


def test_structure_from_reps():
    describe = records.describe_structure
    assert describe(_reps(*[(1600, 330, 60)] * 4, *[(400, 75, 30)] * 4)) == "4×1600 m / 60 s + 4×400 m / 30 s"
    # timed reps: the watch distance isn't round, so the duration names them
    assert describe(_reps((2950, 600, 60), (2980, 600, 60), (3010, 600, 0))) == "3×10 min / 60 s"
    assert describe(_reps((1609.3, 320, 90), (1609.3, 318, 90))) == "2×1 mi / 90 s"
    assert describe(_reps((3000, 600, 120), (3000, 600, 120))) == "2×3 km / 2 min"
    assert describe(_reps((6000, 1200, None))) == "1×6 km"
    # older data with only the measured reps: no structure (it would undercount), only their lengths
    partial = [{"number": 3, "distance_m": 1000, "duration_s": 190}, {"number": 6, "distance_m": 400, "duration_s": 70}]
    assert describe(partial) is None
    assert records.describe_session({"reps": partial}) == "1000 m + 400 m reps"


def test_race_flag_and_earlier_session_reach_the_frame():
    df = records.frame_from_sessions([_session(is_race=True, earlier_hard_session=True)])
    row = df.iloc[0]
    assert row["workout_type"] == "Race" and row["earlier_hard_session"] == 1.0
    assert row["structure"] == "3×1000 m / 60 s"
    assert pd.isna(records.frame_from_sessions([_session()]).iloc[0]["earlier_hard_session"])


def test_stated_earlier_session_overrides_the_logged_ones():
    from lactate_analysis import features

    am = _session(period="AM")
    pm = _session(period="PM")
    alone = _session(date="2026-03-02", period="PM", earlier_hard_session=True)
    easy_am = _session(date="2026-03-03", period="PM", earlier_hard_session=False)
    easy_am_logged = _session(date="2026-03-03", period="AM")
    df = records.frame_from_sessions([am, pm, alone, easy_am, easy_am_logged])
    got = dict(zip(df["date"].dt.strftime("%d") + df["session_period"], features._had_earlier_session_today(df)))
    assert got == {"01AM": False, "01PM": True, "02PM": True, "03AM": False, "03PM": False}
