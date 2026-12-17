"""Derive per-repetition features used by the statistical model and report."""
from __future__ import annotations

import numpy as np
import pandas as pd

MILE_TO_KM = 1.60934


def _pace_deviation_pct(df: pd.DataFrame) -> pd.Series:
    """Heuristic 'was this rep (or the ones before it) too fast' proxy.

    Target = median pace of prior reps in the same session (if at least 2
    prior reps exist), else the session's fastest rep. There is no real
    target-pace column in the source data, so this is always a proxy --
    surfaced as such in the report's caveats section, never as ground truth.
    """
    result = pd.Series(index=df.index, dtype=float)
    for _, group in df.groupby("session_id"):
        idx = group.index
        paces = group["pace_s_per_km"].to_numpy()
        session_fastest = np.nanmin(paces) if len(paces) else np.nan
        targets = np.empty(len(paces))
        for i in range(len(paces)):
            prior = paces[:i]
            prior = prior[~np.isnan(prior)]
            targets[i] = np.median(prior) if len(prior) >= 2 else session_fastest
        result.loc[idx] = (paces - targets) / targets
    return result


_SESSION_PERIOD_ORDER = {"AM": 0, "PM": 1}


def _had_earlier_session_today(df: pd.DataFrame) -> pd.Series:
    """True if another session on the same date has an earlier period (AM
    before PM) -- i.e. this is the second training session of that day.

    This is a real, derivable stand-in for "did I already train earlier
    today", not something that has to stay an unrecorded blind spot: the
    date and AM/PM are always logged, so whether a second same-day session
    happened is a fact already implicit in the data, not a guess.
    """
    period_rank = df["session_period"].map(_SESSION_PERIOD_ORDER).fillna(0)
    min_rank_today = period_rank.groupby(df["date"]).transform("min")
    derived = period_rank > min_rank_today
    # The athlete can say so directly (an earlier hard session that wasn't logged, or a logged one that wasn't hard).
    if "earlier_hard_session" in df.columns:
        stated = pd.to_numeric(df["earlier_hard_session"], errors="coerce")
        return stated.where(stated.notna(), derived.astype(float)).astype(bool)
    return derived


def _previous_pace(df: pd.DataFrame) -> tuple[pd.Series, pd.Series]:
    """Average pace of the reps before each measured rep, and where it came
    from: "sheet" (Prev Avg Pace column), "earlier tests" (mean pace of the
    measured reps before it in the same session, when the column is empty)
    or "none" (first rep, or nothing known: the rep's own pace is used, i.e.
    no correction)."""
    prev = pd.Series(np.nan, index=df.index)
    source = pd.Series("none", index=df.index)
    logged = df["prev_avg_pace_s"] if "prev_avg_pace_s" in df.columns else pd.Series(np.nan, index=df.index)
    for _, group in df.groupby("session_id"):
        paces = group["pace_s_per_km"].to_numpy(float)
        reps = group["rep_number"].to_numpy(float)
        for i, idx in enumerate(group.index):
            if reps[i] <= 1:
                continue
            if pd.notna(logged.loc[idx]):
                prev.loc[idx], source.loc[idx] = float(logged.loc[idx]), "sheet"
            elif i > 0 and not np.isnan(paces[:i]).all():
                prev.loc[idx], source.loc[idx] = float(np.nanmean(paces[:i])), "earlier tests"
    return prev.fillna(df["pace_s_per_km"]), source


# Paces in the sheet are rounded to whole seconds; a reconstructed average may
# fall outside the fastest/slowest range by this much before it is rejected.
SEGMENT_TOLERANCE_S = 1.5


def _segments(df: pd.DataFrame) -> pd.DataFrame:
    """Split each session into segments that end at a measurement.

    Prev Avg Pace is the mean pace of all reps before the measured one, so two
    consecutive measurements give the exact average of the unmeasured reps
    between them: sum(reps 1..b-1) - sum(reps 1..a) over (b-1-a) reps.
    Columns per measured rep:
    - seg_from_rep: first rep of the segment (previous measured rep + 1, or 1)
    - seg_pace_s_per_km: mean pace of the segment's reps including the measured
      one, NaN if it can't be reconstructed
    - between_pace_s_per_km: mean pace of the unmeasured reps just before the
      measured one (NaN if there are none or it's unknown)
    - seg_pace_err_s: worst-case error from the sheet's rounding
    """
    out = pd.DataFrame(index=df.index, columns=["seg_from_rep", "seg_pace_s_per_km", "between_pace_s_per_km", "seg_pace_err_s"], dtype=float)
    logged = df["prev_avg_pace_s"] if "prev_avg_pace_s" in df.columns else pd.Series(np.nan, index=df.index)
    fastest = df["prev_fastest_pace_s"] if "prev_fastest_pace_s" in df.columns else pd.Series(np.nan, index=df.index)
    slowest = df["prev_slowest_pace_s"] if "prev_slowest_pace_s" in df.columns else pd.Series(np.nan, index=df.index)
    for _, group in df.groupby("session_id"):
        prev_rep, prev_sum = 0, 0.0  # reps 1..prev_rep, their pace sum (None = unknown)
        for idx in group.index:
            rep = int(df.at[idx, "rep_number"])
            pace = float(df.at[idx, "pace_s_per_km"])
            out.at[idx, "seg_from_rep"] = prev_rep + 1
            n_between = rep - 1 - prev_rep
            if rep == prev_rep:  # duplicate rep number: same segment, nothing new
                continue
            before = (rep - 1) * float(logged.at[idx]) if pd.notna(logged.at[idx]) else (0.0 if rep == 1 else None)
            if n_between == 0 and prev_sum is not None:
                seg, between, err = pace, np.nan, 0.0
            elif before is not None and prev_sum is not None:
                between = (before - prev_sum) / n_between
                err = 0.5 * ((rep - 1) + max(prev_rep - 1, 0)) / n_between
                tol = SEGMENT_TOLERANCE_S + err
                if pd.notna(fastest.at[idx]) and not (fastest.at[idx] - tol <= between <= slowest.at[idx] + tol):
                    between = np.nan  # inconsistent with the sheet's own range
                seg = (between * n_between + pace) / (n_between + 1) if pd.notna(between) else np.nan
            else:
                seg, between, err = np.nan, np.nan, np.nan
            out.at[idx, "seg_pace_s_per_km"] = seg
            out.at[idx, "between_pace_s_per_km"] = between
            out.at[idx, "seg_pace_err_s"] = err
            # running sum of reps 1..rep for the next segment
            if before is not None:
                prev_sum = before + pace
            elif prev_sum is not None and pd.notna(seg):
                prev_sum = prev_sum + seg * (rep - prev_rep)
            else:
                prev_sum = None
            prev_rep = rep
    return out


def build_feature_frame(df: pd.DataFrame) -> pd.DataFrame:
    df = df.sort_values(["session_id", "rep_number"], kind="stable").copy()

    df["pace_s_per_km"] = df["rep_time_s"] / (df["rep_distance_m"] / 1000.0)
    df["pace_min_per_mi"] = df["pace_s_per_km"] * MILE_TO_KM / 60.0

    df["prev_pace_s_per_km"], df["prev_pace_source"] = _previous_pace(df)
    df = df.join(_segments(df))
    # For the model, the reps right before a measurement matter most: use the
    # unmeasured reps since the last measurement when known.
    recent = df["between_pace_s_per_km"].notna()
    df.loc[recent, "prev_pace_s_per_km"] = df.loc[recent, "between_pace_s_per_km"]
    df.loc[recent, "prev_pace_source"] = "sheet"

    grouped = df.groupby("session_id")
    df["cum_distance_m"] = grouped["rep_distance_m"].cumsum()
    df["cum_time_s"] = grouped["rep_time_s"].cumsum()
    df["prior_lactate"] = grouped["lactate_mmol"].shift(1)
    df["lactate_delta"] = df["lactate_mmol"] - df["prior_lactate"]
    df["had_earlier_session_today"] = _had_earlier_session_today(df)

    project_start = df["date"].min()
    df["days_since_project_start"] = (df["date"] - project_start).dt.days

    cycle_start = df.groupby("cycle_id")["date"].transform("min")
    df["days_since_cycle_start"] = (df["date"] - cycle_start).dt.days

    df["session_mean_pace"] = grouped["pace_s_per_km"].transform("mean")
    df["session_mean_lactate"] = grouped["lactate_mmol"].transform("mean")

    df["pace_deviation_pct"] = _pace_deviation_pct(df)

    return df.reset_index(drop=True)
