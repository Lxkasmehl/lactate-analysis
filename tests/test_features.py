from __future__ import annotations

import pytest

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


def test_segments_reconstruct_unmeasured_reps():
    import numpy as np
    import pandas as pd

    from lactate_analysis.features import _segments

    # 7 reps at 200, 200, 196, 194, 194, 192, 192 s/km; measured after reps 3 and 7
    paces = [200, 200, 196, 194, 194, 192, 192]
    df = pd.DataFrame(
        {
            "session_id": ["a", "a"],
            "rep_number": [3, 7],
            "pace_s_per_km": [196.0, 192.0],
            "prev_avg_pace_s": [np.mean(paces[:2]), np.mean(paces[:6])],
            "prev_fastest_pace_s": [200.0, 192.0],
            "prev_slowest_pace_s": [200.0, 200.0],
        }
    )
    seg = _segments(df)
    assert list(seg["seg_from_rep"]) == [1, 4]
    assert seg["between_pace_s_per_km"].iloc[1] == pytest.approx(np.mean(paces[3:6]))
    assert seg["seg_pace_s_per_km"].iloc[1] == pytest.approx(np.mean(paces[3:7]))
    assert seg["seg_pace_s_per_km"].iloc[0] == pytest.approx(np.mean(paces[:3]))
