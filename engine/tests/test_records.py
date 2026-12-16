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
    pd.testing.assert_frame_equal(df.drop(columns="source_row"), again.drop(columns="source_row"))
