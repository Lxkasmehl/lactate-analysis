from __future__ import annotations

from lactate_analysis import cycles, features, ingest, sessions


def test_build_feature_frame(raw_excel_path, cycles_yaml_path):
    df = ingest.load(raw_excel_path)
    df = sessions.assign_sessions(df)
    cycle_defs = cycles.load_cycle_definitions(cycles_yaml_path)
    df = cycles.attach_cycle_labels(df, cycle_defs)
    out = features.build_feature_frame(df)

    assert "pace_s_per_km" in out.columns

    first_session_id = out["session_id"].iloc[0]
    first_session = out[out["session_id"] == first_session_id].reset_index(drop=True)
    assert first_session["prior_lactate"].isna().iloc[0]
    assert first_session["prior_lactate"].iloc[1] == first_session["lactate_mmol"].iloc[0]

    # rep 3 is the fastest in the session, so it should have the largest (most
    # negative-pace / fastest) pace_deviation_pct relative to earlier reps.
    assert first_session["pace_deviation_pct"].iloc[-1] <= 0

    assert (out["cycle_label"] != "Unlabeled").all()


def test_previous_pace_prefers_sheet_then_earlier_tests():
    import numpy as np
    import pandas as pd

    from lactate_analysis.features import _previous_pace

    df = pd.DataFrame(
        {
            "session_id": ["a", "a", "a", "b", "b"],
            "rep_number": [1, 3, 6, 2, 4],
            "pace_s_per_km": [200.0, 198.0, 196.0, 190.0, 186.0],
            "prev_avg_pace_s": [np.nan, np.nan, 195.0, np.nan, np.nan],
        }
    )
    prev, source = _previous_pace(df)
    assert list(source) == ["none", "earlier tests", "sheet", "none", "earlier tests"]
    assert list(prev) == [200.0, 200.0, 195.0, 190.0, 190.0]
