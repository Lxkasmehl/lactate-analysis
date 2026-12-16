"""Whole workouts as plain records, and the conversion to and from the
canonical per-measurement frame that ingest.load() produces.

A session record:
    {"date": "2026-12-01", "period": "AM", "workout_type": ..., "surface": ...,
     "temperature_c": ..., "humidity_pct": ..., "shoe": "name or None",
     "strava_activity_id": ...,
     "reps": [{"number", "distance_m", "duration_s", "rest_s", "rest_type",
               "heart_rate", "incline_pct", "surface"}],
     "measurements": [{"after_rep", "mmol", "workout_type",
                       "prev_avg_pace_s", "prev_fastest_pace_s", "prev_slowest_pace_s"}]}

Reps may be incomplete (older data only has the measured ones); for those the
measurement keeps a stored summary of the reps before it (prev_*). Without a
stored summary it is computed from the reps, when every rep before the
measurement is stored with distance and time.
"""
from __future__ import annotations

import math

import numpy as np
import pandas as pd

from .ingest import CATEGORICAL_COLUMNS, NUMERIC_COLUMNS, PREV_PACE_COLUMNS


def _num(value) -> float | None:
    if value is None:
        return None
    try:
        f = float(value)
    except (TypeError, ValueError):
        return None
    return None if math.isnan(f) else f


def _text(value) -> str | None:
    if value is None or (isinstance(value, float) and math.isnan(value)) or value is pd.NA:
        return None
    s = str(value).strip()
    return s or None


def rep_pace_s_per_km(rep: dict) -> float | None:
    d, t = _num(rep.get("distance_m")), _num(rep.get("duration_s"))
    if not d or not t or d <= 0 or t <= 0:
        return None
    return t / d * 1000.0


def previous_paces(reps_by_number: dict[int, dict], after_rep: int) -> tuple[float, float, float] | None:
    """(avg, fastest, slowest) pace of reps 1..after_rep-1, or None unless all are known."""
    if after_rep <= 1:
        return None
    paces = [rep_pace_s_per_km(reps_by_number[n]) if n in reps_by_number else None for n in range(1, after_rep)]
    if any(p is None for p in paces):
        return None
    return float(np.mean(paces)), float(min(paces)), float(max(paces))


def frame_from_sessions(sessions: list[dict]) -> pd.DataFrame:
    """Canonical per-measurement frame (same columns as ingest.load())."""
    rows = []
    for session in sorted(sessions, key=lambda s: (str(s["date"]), s.get("period") or "AM")):
        reps = {int(r["number"]): r for r in session.get("reps") or []}
        for m in sorted(session.get("measurements") or [], key=lambda m: int(m["after_rep"])):
            n = int(m["after_rep"])
            rep = reps.get(n, {})
            stored = (m.get("prev_avg_pace_s"), m.get("prev_fastest_pace_s"), m.get("prev_slowest_pace_s"))
            prev = stored if _num(stored[0]) is not None else (previous_paces(reps, n) or stored)
            rows.append({
                "date": pd.Timestamp(session["date"]),
                "session_period": (session.get("period") or "AM").upper(),
                "workout_type": _text(m.get("workout_type")) or _text(session.get("workout_type")),
                "rep_distance_m": _num(rep.get("distance_m")),
                "rep_time_s": _num(rep.get("duration_s")),
                "surface": _text(rep.get("surface")) or _text(session.get("surface")),
                "incline_pct": _num(rep.get("incline_pct")),
                "lactate_mmol": _num(m.get("mmol")),
                "rep_number": float(n),
                "rest_type": _text(rep.get("rest_type")),
                "rest_duration_s": _num(rep.get("rest_s")),
                "heart_rate": _num(rep.get("heart_rate")),
                "temperature_c": _num(session.get("temperature_c")),
                "humidity_pct": _num(session.get("humidity_pct")),
                "shoes": _text(session.get("shoe")),
                "prev_avg_pace_s": _num(prev[0]),
                "prev_fastest_pace_s": _num(prev[1]),
                "prev_slowest_pace_s": _num(prev[2]),
                "strava_id": _num(session.get("strava_activity_id")),
                "indoor_outdoor": None,
            })
    df = pd.DataFrame(rows)
    if df.empty:
        return df
    df["source_row"] = np.arange(2, len(df) + 2)
    for col in NUMERIC_COLUMNS + PREV_PACE_COLUMNS + ["rep_distance_m", "rep_time_s", "rest_duration_s"]:
        if col in df.columns:
            df[col] = pd.to_numeric(df[col], errors="coerce").astype(float)
    for col in CATEGORICAL_COLUMNS + ["session_period"]:
        df[col] = df[col].astype("string")
    return df


def sessions_from_frame(df: pd.DataFrame) -> list[dict]:
    """Group a canonical frame (e.g. a spreadsheet) into session records. Only
    the measured reps are known; their prev_* summaries are kept."""
    from .sessions import assign_sessions

    df = assign_sessions(df.copy())
    out = []
    for _, group in df.groupby("session_id", sort=True):
        first = group.iloc[0]
        constant = lambda col: _text(first.get(col)) if group[col].nunique(dropna=False) == 1 else None  # noqa: E731
        session_surface = constant("surface")
        strava = _num(first.get("strava_id"))
        session = {
            "date": first["date"].date().isoformat(),
            "period": str(first["session_period"]),
            "workout_type": constant("workout_type"),
            "surface": session_surface,
            "temperature_c": _num(first.get("temperature_c")),
            "humidity_pct": _num(first.get("humidity_pct")),
            "shoe": _text(first.get("shoes")),
            "strava_activity_id": str(int(strava)) if strava else None,
            "reps": [],
            "measurements": [],
        }
        for _, row in group.iterrows():
            n = int(row["rep_number"])
            session["reps"].append({
                "number": n,
                "distance_m": _num(row.get("rep_distance_m")),
                "duration_s": _num(row.get("rep_time_s")),
                "rest_s": _num(row.get("rest_duration_s")),
                "rest_type": _text(row.get("rest_type")),
                "heart_rate": _num(row.get("heart_rate")),
                "incline_pct": _num(row.get("incline_pct")),
                "surface": None if session_surface else _text(row.get("surface")),
            })
            session["measurements"].append({
                "after_rep": n,
                "mmol": _num(row.get("lactate_mmol")),
                "workout_type": None if session["workout_type"] else _text(row.get("workout_type")),
                "prev_avg_pace_s": _num(row.get("prev_avg_pace_s")),
                "prev_fastest_pace_s": _num(row.get("prev_fastest_pace_s")),
                "prev_slowest_pace_s": _num(row.get("prev_slowest_pace_s")),
            })
        out.append(session)
    return out
