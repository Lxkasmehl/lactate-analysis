from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from lactate_analysis import fitness_model, heart_rate_model, report_data, report_html

# Small draws keep the suite fast; tests check direction and rough size of
# known synthetic effects, not tight numerical precision.
FAST_SAMPLE_KWARGS = dict(draws=300, tune=300, chains=2)

TRUE_STEEPNESS = 0.085  # exponential part, per s/km faster
TRUE_BASELINE = 0.9  # mmol/L
TRUE_TREADMILL_COST = -12.0  # s/km, treadmill easier
START_FITNESS, END_FITNESS = 205.0, 195.0  # pace at 2.0 mmol/L, s/km


def _make_synthetic_df(n_weeks: int = 40, seed: int = 0) -> pd.DataFrame:
    """Double-threshold days (AM ~2.0, PM ~3.0 mmol/L) with steadily improving
    fitness and a known treadmill effect; every other session on the treadmill."""
    rng = np.random.default_rng(seed)
    rows = []
    start = pd.Timestamp("2025-01-06")
    for week in range(n_weeks):
        fitness = START_FITNESS + (END_FITNESS - START_FITNESS) * week / (n_weeks - 1)
        date = start + pd.Timedelta(days=7 * week + 1)
        for period, target in (("AM", 2.0), ("PM", 3.0)):
            treadmill = (week + (period == "PM")) % 2 == 1
            day_form = rng.normal(0, 0.05)
            # The athlete aims for the lactate target, so the pace is chosen
            # around the pace that would produce it.
            target_pace = (
                fitness
                - np.log((target - TRUE_BASELINE) / (2.0 - TRUE_BASELINE)) / TRUE_STEEPNESS
                + (TRUE_TREADMILL_COST if treadmill else 0)
            )
            for rep in range(1, 4):
                pace = target_pace + rng.normal(0, 3)
                effective = pace - (TRUE_TREADMILL_COST if treadmill else 0)
                lactate = TRUE_BASELINE + (2.0 - TRUE_BASELINE) * np.exp(
                    TRUE_STEEPNESS * (fitness - effective) + day_form
                )
                log_lac = np.log(lactate) + rng.normal(0, 0.05)
                rows.append(
                    {
                        "date": date,
                        "session_period": period,
                        "session_id": f"{date:%Y%m%d}_{period}",
                        "rep_number": rep * 3,
                        "pace_s_per_km": pace,
                        "lactate_mmol": float(np.exp(log_lac)),
                        "rep_time_s": 300.0,
                        "rep_distance_m": 1500.0,
                        "rest_duration_s": 60.0,
                        "rest_type": "Stand",
                        "surface": "Treadmill" if treadmill else "Track",
                        "incline_pct": 0.0 if treadmill else np.nan,
                        "temperature_c": 12.0,
                        "humidity_pct": np.nan,
                        "shoes": "Fast Shoe" if (week % 4 == 0 and period == "AM") else np.nan,
                        "heart_rate": 160 + 15 * log_lac - 15 * np.log(2.0) + rng.normal(0, 2),
                        "had_earlier_session_today": period == "PM",
                        "workout_type": "Double Threshold - Long Reps",
                    }
                )
    return pd.DataFrame(rows)


@pytest.fixture(scope="module")
def fitted():
    df = _make_synthetic_df()
    fit = fitness_model.fit(df, **FAST_SAMPLE_KWARGS)
    return df, fit, fitness_model.summarize(fit, [2.0, 3.0])


def test_detects_fitness_improvement(fitted):
    _, _, summary = fitted
    trend = [w for w in summary["trend"]["2.0"] if w["has_data"]]
    first, last = trend[0]["median"], trend[-1]["median"]
    assert last < first - 4  # true improvement is 10 s/km
    assert abs(first - START_FITNESS) < 6
    assert abs(last - END_FITNESS) < 6


def test_recovers_treadmill_effect_and_slope(fitted):
    _, _, summary = fitted
    # Synthetic treadmill sessions are the only indoor ones, so only the sum
    # of the indoor and treadmill effects is identifiable.
    planner = summary["planner"]
    keys = planner["factor_keys"]
    combined = np.array([c[keys.index("indoor")] + c[keys.index("treadmill")] for c in planner["cost"]])
    assert np.percentile(combined, 2.5) < TRUE_TREADMILL_COST < np.percentile(combined, 97.5)
    assert combined.std() < 3.0
    true_gap = np.log((3.0 - TRUE_BASELINE) / (2.0 - TRUE_BASELINE)) / TRUE_STEEPNESS
    gap = summary["curve"]["s_per_km_2_to_3"]
    assert gap["lo95"] < true_gap < gap["hi95"]


def test_three_mmol_trend_is_faster_than_two(fitted):
    _, _, summary = fitted
    for w2, w3 in zip(summary["trend"]["2.0"], summary["trend"]["3.0"]):
        assert w3["median"] < w2["median"]


def test_normalized_session_pace_removes_treadmill_advantage(fitted):
    _, _, summary = fitted
    sessions = pd.DataFrame(summary["sessions"])
    raw_gap = (
        sessions.loc[sessions["surface"] == "Treadmill", "mean_pace_s_per_km"].mean()
        - sessions.loc[sessions["surface"] == "Track", "mean_pace_s_per_km"].mean()
    )
    normalized = sessions["normalized_pace"].map(lambda p: p["2.0"])
    normalized_gap = (
        normalized[sessions["surface"] == "Treadmill"].mean() - normalized[sessions["surface"] == "Track"].mean()
    )
    assert abs(normalized_gap) < abs(raw_gap) / 2


def test_heart_rate_rises_with_lactate():
    hr = heart_rate_model.fit_and_summarize(_make_synthetic_df(n_weeks=20), [2.0, 3.0], **FAST_SAMPLE_KWARGS)
    standard = next(s for s in hr["structures"] if s["label"].startswith("1 mile"))
    assert standard["hr"]["3.0"]["median"] > standard["hr"]["2.0"]["median"]
    assert abs(standard["hr"]["2.0"]["median"] - 160) < 4


def test_summary_and_report_render(fitted, tmp_path):
    df, _, fitness_summary = fitted
    cycle_defs = [
        {"id": "c1", "label": "Early", "start_date": pd.Timestamp("2025-01-01"), "end_date": pd.Timestamp("2025-05-31")},
        {"id": "c2", "label": "Late", "start_date": pd.Timestamp("2025-06-01"), "end_date": pd.Timestamp.max},
    ]
    validation_report = {
        "n_rows_total": len(df),
        "date_range": [str(df["date"].min().date()), str(df["date"].max().date())],
        "covariate_fill_rates": {"temperature_c": 1.0},
    }
    summary = report_data.build_summary(df, validation_report, fitness_summary, cycle_defs)
    assert summary["cycles"][1]["change_vs_previous"]["verdict"] == "faster"
    out = tmp_path / "report.html"
    report_html.write_report(summary, out)
    assert "Lactate Fitness Report" in out.read_text(encoding="utf-8")


def test_format_pace():
    assert report_html.format_pace(195.0) == "3:15/km (5:14/mi)"


def test_held_pace_changes_counts_both_directions():
    df = pd.DataFrame(
        {
            "session_id": ["a", "a", "a", "b", "b", "c", "c"],
            "rep_number": [2, 4, 6, 1, 3, 1, 2],
            "pace_s_per_km": [210.0, 210.0, 209.0, 200.0, 200.5, 200.0, 190.0],
            "lactate_mmol": [1.9, 1.6, 1.62, 2.0, 2.6, 2.0, 3.0],
        }
    )
    counts = fitness_model.held_pace_changes(df)
    # session c changed pace by 10 s/km and is not counted
    assert counts == {"down": 1, "same": 1, "up": 1, "n_whole_segments": 0, "n": 3, "tolerance_s_per_km": 2.0}

    # whole segments decide when known: same measured reps, but faster reps in between
    df["seg_pace_s_per_km"] = [210.0, 210.0, 204.0, 200.0, 200.0, 200.0, 190.0]
    counts = fitness_model.held_pace_changes(df)
    assert counts["n_whole_segments"] == 2 and counts["n"] == 2


def test_accumulated_work_prior_is_neutral():
    factor = next(f for f in fitness_model.FACTORS if f.key == "accumulated_work")
    assert factor.prior_mean == 0.0


def test_within_session_by_level_and_planner_export(fitted):
    _, _, summary = fitted
    within = summary["within_session"]
    assert [row["lactate"] for row in within["by_level"]] == fitness_model.WITHIN_SESSION_LEVELS
    assert 0.5 <= within["prob_depends_on_level"] <= 1.0
    planner = summary["planner"]
    assert len(planner["drift_vs_level"]) == len(planner["steepness"])
