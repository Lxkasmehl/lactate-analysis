"""Training between lactate measurements: breaks and easy-only stretches (entered or found in watch data), running
per day from the watch, and the resulting correction of the fitness trend around a break."""
from __future__ import annotations

import datetime as dt
import logging
from collections.abc import Callable

from lactate_analysis import detraining
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from .models import TrainingDay, TrainingPhase, TrainingSession

log = logging.getLogger("lactate.training")
REFERENCE = "2.0"
RUN_TYPES = ("running", "treadmill_running", "trail_running", "track_running", "street_running", "indoor_running")
EASY_MIN_M = 5000.0
# Garmin's training-effect label: these mean a workout; an empty or UNKNOWN label means the watch didn't rate the run
WORKOUT_LABELS = ("TEMPO", "LACTATE_THRESHOLD", "VO2MAX", "ANAEROBIC_CAPACITY", "SPEED")
STALE_DAYS = 3


def today() -> dt.date:
    return dt.date.today()


def phase_json(p: TrainingPhase) -> dict:
    return {"id": p.id, "kind": p.kind, "start_date": p.start_date.isoformat(),
            "end_date": p.end_date.isoformat() if p.end_date else None, "note": p.note, "source": p.source}


def load_phases(db: Session, athlete_id: str) -> list[TrainingPhase]:
    return list(db.scalars(select(TrainingPhase).where(TrainingPhase.athlete_id == athlete_id)
                           .order_by(TrainingPhase.start_date)))


def _overlaps(a: TrainingPhase, b: TrainingPhase) -> bool:
    far = dt.date.max
    return a.start_date <= (b.end_date or far) and b.start_date <= (a.end_date or far)


def _engine_phases(phases: list[TrainingPhase], data_until: dt.date | None = None) -> list[detraining.Phase]:
    """The athlete's own entries win: phases found in watch data that overlap one are left out. A found phase that is
    still going ends where the watch data end (a broken connection isn't a break)."""
    own = [p for p in phases if p.source == "manual"]
    kept = [p for p in phases if p.source == "manual" or not any(_overlaps(p, o) for o in own)]
    out = []
    for p in kept:
        end = p.end_date
        if p.source != "manual" and end is None and data_until is not None:
            end = data_until
        out.append(detraining.Phase(p.kind, p.start_date, end, p.source, p.note))
    return out


def load_days(db: Session, athlete_id: str) -> list[TrainingDay]:
    return list(db.scalars(select(TrainingDay).where(TrainingDay.athlete_id == athlete_id).order_by(TrainingDay.date)))


def last_measurement(db: Session, athlete_id: str) -> dt.date | None:
    return db.scalar(select(func.max(TrainingSession.date)).where(TrainingSession.athlete_id == athlete_id))


def measurement_dates(db: Session, athlete_id: str) -> list[dt.date]:
    return sorted(set(db.scalars(select(TrainingSession.date).where(TrainingSession.athlete_id == athlete_id))))


def correction_json(db: Session, athlete_id: str, summary: dict | None) -> dict | None:
    """The correction in s/km at the reference lactate, from the last measurement before a recent break (or the last
    measurement) to today, or None without an analysis."""
    measured = measurement_dates(db, athlete_id)
    pace = (((summary or {}).get("status") or {}).get("current") or {}).get(REFERENCE, {}).get("median")
    if not measured or not pace:
        return None
    until = today()
    days = load_days(db, athlete_id)
    data_until = max(d.date for d in days) if days else None
    stale = data_until is not None and data_until < until - dt.timedelta(days=STALE_DAYS)
    phases = _engine_phases(load_phases(db, athlete_id), data_until if stale else None)
    since = detraining.anchor(measured, phases, until)
    workouts = set(measured) | {d.date for d in days if d.workouts}
    c = detraining.correction(since, until, phases, workouts)
    last = measured[-1]
    return {
        "since": since.isoformat(), "last_measurement": last.isoformat(), "until": until.isoformat(),
        "days": (until - last).days, "basis": "watch" if days and not stale else "phases",
        "median_s": round(c.median * pace, 1), "lo_s": round(c.lo * pace, 1), "hi_s": round(c.hi * pace, 1),
        "reference_pace_s": pace,
        "daily_s": [round(x * pace, 1) for x in c.daily_median],
        "phases": [{"kind": p.kind, "start_date": p.start.isoformat(), "end_date": p.end.isoformat() if p.end else None,
                    "source": p.source, "note": p.note} for p in c.phases],
    }


def weeks_json(db: Session, athlete_id: str) -> list[dict]:
    """Running per week (Monday start) with the efficiency of easy runs, from the watch days."""
    weeks: dict[dt.date, dict] = {}
    for d in load_days(db, athlete_id):
        monday = d.date - dt.timedelta(days=d.date.weekday())
        w = weeks.setdefault(monday, {"km": 0.0, "min": 0.0, "runs": 0, "easy_m": 0.0, "easy_beats": 0.0, "workouts": 0})
        w["workouts"] += d.workouts
        w["km"] += d.run_km
        w["min"] += d.run_min
        w["runs"] += d.runs
        w["easy_m"] += d.easy_m
        w["easy_beats"] += d.easy_beats
    return [{"week_start": k.isoformat(), "km": round(v["km"], 1), "minutes": round(v["min"]), "runs": v["runs"],
             "workouts": v["workouts"], "efficiency": round(v["easy_m"] / v["easy_beats"], 2) if v["easy_beats"] > 0 else None}
            for k, v in sorted(weeks.items())]


# ---------- watch data (Garmin service, only for the operator's own account) ----------

def days_from_activities(activities: list[dict], session_dates: set[dt.date]) -> dict[dt.date, dict]:
    """Per-day sums from the Garmin service's activity list. Easy runs: 5 km or more, with heart rate, not on a day
    with a lactate session (those are workouts)."""
    out: dict[dt.date, dict] = {}
    for a in activities:
        if (a.get("type") or "") not in RUN_TYPES:
            continue
        day = dt.date.fromisoformat(str(a["start_local"])[:10])
        seconds = a.get("moving_s") or a.get("duration_s") or 0.0
        meters = a.get("distance_m") or 0.0
        d = out.setdefault(day, {"run_km": 0.0, "run_min": 0.0, "runs": 0, "easy_m": 0.0, "easy_beats": 0.0,
                                 "workouts": 0, "rated": 0})
        d["run_km"] += meters / 1000
        d["run_min"] += seconds / 60
        d["runs"] += 1
        label = (a.get("training_effect") or "").upper()
        if label and label != "UNKNOWN":
            d["rated"] += 1
        if label in WORKOUT_LABELS:
            d["workouts"] += 1
        hr = a.get("average_hr")
        if meters >= EASY_MIN_M and hr and seconds and day not in session_dates:
            d["easy_m"] += meters
            d["easy_beats"] += hr * seconds / 60
    return out


def store_days(db: Session, athlete_id: str, start: dt.date, end: dt.date, days: dict[dt.date, dict]) -> None:
    """Replace the days from start to end. Days without a run are stored too (zeros), so the stored range shows how
    far the data reach: a gap at the end means the connection stopped, not a break."""
    db.execute(delete(TrainingDay).where(TrainingDay.athlete_id == athlete_id, TrainingDay.date >= start,
                                         TrainingDay.date <= end))
    empty = {"run_km": 0.0, "run_min": 0.0, "runs": 0, "easy_m": 0.0, "easy_beats": 0.0, "workouts": 0, "rated": 0}
    for i in range((end - start).days + 1):
        day = start + dt.timedelta(days=i)
        db.add(TrainingDay(athlete_id=athlete_id, date=day, **days.get(day, empty)))
    db.flush()


def refresh_detected_phases(db: Session, athlete_id: str) -> None:
    """Breaks and easy-only stretches found in the watch days, replacing the earlier ones found there. Workouts: rated
    as one by the watch, or a logged lactate session."""
    days = load_days(db, athlete_id)
    db.execute(delete(TrainingPhase).where(TrainingPhase.athlete_id == athlete_id, TrainingPhase.source == "garmin"))
    if days:
        workouts = {d.date for d in days if d.workouts} | set(measurement_dates(db, athlete_id))
        rated = {d.date for d in days if d.rated}
        found = detraining.detect_phases({d.date: d.run_km for d in days}, {d.date: d.run_min for d in days},
                                         max(d.date for d in days), workouts, rated)
        for p in found:
            db.add(TrainingPhase(athlete_id=athlete_id, kind=p.kind, start_date=p.start, end_date=p.end,
                                 source="garmin", note=""))
    db.flush()


HISTORY_START = dt.date(2023, 1, 1)
RECENT_DAYS = 14


def sync(db: Session, athlete_id: str, fetch: Callable[[dt.date, dt.date], list[dict]], pause: Callable[[], None]) -> int:
    """Fetch activities: the whole history once (month by month), afterwards the last two weeks. Returns the number of
    days with running stored."""
    session_dates = set(db.scalars(select(TrainingSession.date).where(TrainingSession.athlete_id == athlete_id)))
    have = db.scalar(select(func.min(TrainingDay.date)).where(TrainingDay.athlete_id == athlete_id))
    end = today()
    if have is None:
        chunks, start = [], HISTORY_START
        while start <= end:
            stop = min((start.replace(day=28) + dt.timedelta(days=4)).replace(day=1) - dt.timedelta(days=1), end)
            chunks.append((start, stop))
            start = stop + dt.timedelta(days=1)
    else:
        chunks = [(end - dt.timedelta(days=RECENT_DAYS), end)]
    stored = 0
    for start, stop in chunks:
        days = days_from_activities(fetch(start, stop), session_dates)
        store_days(db, athlete_id, start, stop, days)
        stored += sum(1 for d in days.values() if d["runs"])
        db.commit()
        if len(chunks) > 1:
            pause()
    refresh_detected_phases(db, athlete_id)
    db.commit()
    return stored
