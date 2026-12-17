"""Whole workouts as plain records, and the conversion to and from the
canonical per-measurement frame that ingest.load() produces.

A session record:
    {"date": "2026-12-01", "period": "AM", "workout_type": ..., "surface": ...,
     "is_race": False, "earlier_hard_session": None (derive from the logged sessions) / True / False,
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


_MILE_M = 1609.344


def _rep_label(rep: dict) -> str | None:
    """'1600 m', '1 mi', '3 km' for a round distance, else the duration ('10 min', '90 s')."""
    d, t = _num(rep.get("distance_m")), _num(rep.get("duration_s"))
    if d and d > 0:
        for miles in (1, 2, 3):
            if abs(d - miles * _MILE_M) <= 5:
                return f"{miles} mi"
        if abs(d - round(d / 100) * 100) <= 2:  # a round distance: the rep was set by distance
            d = round(d / 100) * 100
            return f"{d // 1000:.0f} km" if d >= 3000 and d % 1000 == 0 else f"{d:.0f} m"
    if t and t > 0:
        return f"{t / 60:g} min" if t >= 60 and t % 30 == 0 else f"{t:.0f} s" if t < 120 else f"{round(t / 60):.0f} min"
    return None


def _rest_label(rest) -> str:
    r = _num(rest)
    if not r:
        return "0 s"
    return f"{r:.0f} s" if r < 120 else f"{r / 60:g} min" if r % 30 == 0 else f"{int(r // 60)}:{int(r % 60):02d} min"


def describe_structure(reps: list[dict]) -> str | None:
    """The workout as it was run, from its reps: '4×1600 m / 60 s + 4×400 m / 30 s'. None unless every rep from 1 up
    to the last one is stored (older data keeps only the measured reps, so a summary would be wrong)."""
    by_number = {int(r["number"]): r for r in reps if r.get("number") is not None}
    if not by_number or sorted(by_number) != list(range(1, max(by_number) + 1)):
        return None
    groups: list[list] = []
    for n in sorted(by_number):
        rep = by_number[n]
        label = _rep_label(rep)
        if label is None:
            return None
        rest = _rest_label(rep.get("rest_s")) if n < max(by_number) else None
        if groups and groups[-1][1] == label and (groups[-1][2] == rest or rest is None):
            groups[-1][0] += 1
        else:
            groups.append([1, label, rest])
    parts = []
    for i, (count, label, rest) in enumerate(groups):
        rest = rest or (groups[i + 1][2] if i + 1 < len(groups) else None)
        parts.append(f"{count}×{label}" + (f" / {rest}" if rest and count > 1 else ""))
    return " + ".join(parts)


def describe_rep_sizes(reps: list[dict]) -> str | None:
    """For older data with only the measured reps: their lengths, '1600 m reps' or '1000 m + 400 m reps'."""
    labels = []
    for rep in sorted(reps, key=lambda r: int(r.get("number") or 0)):
        label = _rep_label(rep)
        if label and label not in labels:
            labels.append(label)
    return f"{' + '.join(labels)} reps" if labels else None


def describe_session(session: dict) -> str | None:
    reps = session.get("reps") or []
    return describe_structure(reps) or describe_rep_sizes(reps)


def frame_from_sessions(sessions: list[dict]) -> pd.DataFrame:
    """Canonical per-measurement frame (same columns as ingest.load())."""
    rows = []
    for session in sorted(sessions, key=lambda s: (str(s["date"]), s.get("period") or "AM")):
        reps = {int(r["number"]): r for r in session.get("reps") or []}
        structure = describe_session(session)
        earlier = session.get("earlier_hard_session")
        for m in sorted(session.get("measurements") or [], key=lambda m: int(m["after_rep"])):
            n = int(m["after_rep"])
            rep = reps.get(n, {})
            stored = (m.get("prev_avg_pace_s"), m.get("prev_fastest_pace_s"), m.get("prev_slowest_pace_s"))
            prev = stored if _num(stored[0]) is not None else (previous_paces(reps, n) or stored)
            rows.append({
                "date": pd.Timestamp(session["date"]),
                "session_period": (session.get("period") or "AM").upper(),
                # A race is left out of the model (config.MAX_EFFORT_WORKOUT_TYPES); other types are only labels.
                "workout_type": "Race" if session.get("is_race") else _text(m.get("workout_type")) or _text(session.get("workout_type")),
                "structure": structure,
                "earlier_hard_session": None if earlier is None else float(bool(earlier)),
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
    for col in CATEGORICAL_COLUMNS + ["session_period", "structure"]:
        df[col] = df[col].astype("string")
    df["earlier_hard_session"] = pd.to_numeric(df["earlier_hard_session"], errors="coerce").astype(float)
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
