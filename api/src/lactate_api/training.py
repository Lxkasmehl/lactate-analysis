"""Training between lactate measurements: breaks and reduced training (entered or found in watch data), running
per day from the watch, and the resulting correction of the fitness trend since the last measurement."""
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


def _engine_phases(phases: list[TrainingPhase]) -> list[detraining.Phase]:
    """The athlete's own entries win: phases found in watch data that overlap one are left out."""
    own = [p for p in phases if p.source == "manual"]
    kept = [p for p in phases if p.source == "manual" or not any(_overlaps(p, o) for o in own)]
    return [detraining.Phase(p.kind, p.start_date, p.end_date, p.source, p.note) for p in kept]


def load_days(db: Session, athlete_id: str) -> list[TrainingDay]:
    return list(db.scalars(select(TrainingDay).where(TrainingDay.athlete_id == athlete_id).order_by(TrainingDay.date)))


def last_measurement(db: Session, athlete_id: str) -> dt.date | None:
    return db.scalar(select(func.max(TrainingSession.date)).where(TrainingSession.athlete_id == athlete_id))


def correction_json(db: Session, athlete_id: str, summary: dict | None) -> dict | None:
    """The correction since the last measurement in s/km at the reference lactate, or None without an analysis."""
    since = last_measurement(db, athlete_id)
    pace = (((summary or {}).get("status") or {}).get("current") or {}).get(REFERENCE, {}).get("median")
    if since is None or not pace:
        return None
    until = today()
    days = load_days(db, athlete_id)
    minutes = {d.date: d.run_min for d in days} or None
    if minutes is not None and max(minutes) < until - dt.timedelta(days=3):
        minutes = None  # watch data stopped (connection broken): don't read that as a break
    c = detraining.correction(since, until, minutes, _engine_phases(load_phases(db, athlete_id)))
    return {
        "since": since.isoformat(), "until": until.isoformat(), "days": (until - since).days,
        "basis": "watch" if minutes else "phases",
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
        w = weeks.setdefault(monday, {"km": 0.0, "min": 0.0, "runs": 0, "easy_m": 0.0, "easy_beats": 0.0})
        w["km"] += d.run_km
        w["min"] += d.run_min
        w["runs"] += d.runs
        w["easy_m"] += d.easy_m
        w["easy_beats"] += d.easy_beats
    return [{"week_start": k.isoformat(), "km": round(v["km"], 1), "minutes": round(v["min"]), "runs": v["runs"],
             "efficiency": round(v["easy_m"] / v["easy_beats"], 2) if v["easy_beats"] > 0 else None}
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
        d = out.setdefault(day, {"run_km": 0.0, "run_min": 0.0, "runs": 0, "easy_m": 0.0, "easy_beats": 0.0})
        d["run_km"] += meters / 1000
        d["run_min"] += seconds / 60
        d["runs"] += 1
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
    empty = {"run_km": 0.0, "run_min": 0.0, "runs": 0, "easy_m": 0.0, "easy_beats": 0.0}
    for i in range((end - start).days + 1):
        day = start + dt.timedelta(days=i)
        db.add(TrainingDay(athlete_id=athlete_id, date=day, **days.get(day, empty)))
    db.flush()


def refresh_detected_phases(db: Session, athlete_id: str) -> None:
    """Breaks and reduced weeks found in the watch days, replacing the earlier ones found there."""
    days = load_days(db, athlete_id)
    db.execute(delete(TrainingPhase).where(TrainingPhase.athlete_id == athlete_id, TrainingPhase.source == "garmin"))
    if days:
        found = detraining.detect_phases({d.date: d.run_km for d in days}, {d.date: d.run_min for d in days}, today())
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
