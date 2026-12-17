"""Training data <-> database, and queueing model fits."""
from __future__ import annotations

import datetime as dt
import hashlib
import json

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from lactate_analysis.fitness_model import MODEL_VERSION
from lactate_analysis.records import describe_session

from .models import Cycle, LactateMeasurement, ModelRun, Rep, Shoe, TrainingSession
from .schemas import SessionIn

REP_FIELDS = ("number", "distance_m", "duration_s", "rest_s", "rest_type", "heart_rate", "incline_pct", "surface")
MEASUREMENT_FIELDS = ("after_rep", "mmol", "workout_type", "prev_avg_pace_s", "prev_fastest_pace_s",
                      "prev_slowest_pace_s")


def session_record(ts: TrainingSession) -> dict:
    return {
        "id": ts.id,
        "date": ts.date.isoformat(),
        "period": ts.period,
        "workout_type": ts.workout_type,
        "is_race": ts.is_race,
        "earlier_hard_session": ts.earlier_hard_session,
        "surface": ts.surface,
        "temperature_c": ts.temperature_c,
        "humidity_pct": ts.humidity_pct,
        "shoe": ts.shoe.name if ts.shoe else None,
        "strava_activity_id": ts.strava_activity_id,
        "notes": ts.notes,
        "source": ts.source,
        "reps": [{f: getattr(r, f) for f in REP_FIELDS} for r in ts.reps],
        "measurements": [{f: getattr(m, f) for f in MEASUREMENT_FIELDS} for m in ts.measurements],
    }


def session_json(ts: TrainingSession) -> dict:
    """The record plus what the app shows: the workout's structure from its reps ("4×1600 m / 60 s"), or for older
    data with only the measured reps their lengths ("1600 m reps")."""
    record = session_record(ts)
    record["label"] = describe_session(record) or ts.workout_type
    return record


def _shoe(db: Session, athlete_id: str, name: str | None) -> Shoe | None:
    name = (name or "").strip()
    if not name:
        return None
    shoe = db.scalar(select(Shoe).where(Shoe.athlete_id == athlete_id, Shoe.name == name))
    if shoe is None:
        shoe = Shoe(athlete_id=athlete_id, name=name)
        db.add(shoe)
        db.flush()
    return shoe


def apply_session(db: Session, athlete_id: str, data: SessionIn, source: str,
                  existing: TrainingSession | None = None) -> TrainingSession:
    ts = existing or TrainingSession(athlete_id=athlete_id, source=source)
    ts.date, ts.period = data.date, data.period
    ts.workout_type, ts.surface = data.workout_type, data.surface
    ts.is_race = data.is_race or (data.workout_type or "").strip().lower() == "race"
    ts.earlier_hard_session = data.earlier_hard_session
    ts.temperature_c, ts.humidity_pct = data.temperature_c, data.humidity_pct
    ts.shoe = _shoe(db, athlete_id, data.shoe)
    ts.strava_activity_id = data.strava_activity_id or None
    ts.notes = data.notes
    # Replace children wholesale; flush the deletes first so unique (session, number) can't clash.
    ts.reps.clear()
    ts.measurements.clear()
    if existing is not None:
        db.flush()
    ts.reps.extend(Rep(**r.model_dump()) for r in sorted(data.reps, key=lambda r: r.number))
    ts.measurements.extend(LactateMeasurement(**m.model_dump())
                           for m in sorted(data.measurements, key=lambda m: m.after_rep))
    db.add(ts)
    db.flush()
    return ts


def load_sessions(db: Session, athlete_id: str) -> list[TrainingSession]:
    return list(db.scalars(
        select(TrainingSession).where(TrainingSession.athlete_id == athlete_id)
        .options(selectinload(TrainingSession.reps), selectinload(TrainingSession.measurements),
                 selectinload(TrainingSession.shoe))
        .order_by(TrainingSession.date.desc(), TrainingSession.period.desc())).all())


def cycle_definitions(db: Session, athlete_id: str) -> list[dict]:
    import pandas as pd

    cycles = db.scalars(select(Cycle).where(Cycle.athlete_id == athlete_id).order_by(Cycle.start_date)).all()
    return [{"id": c.id, "label": c.label, "start_date": pd.Timestamp(c.start_date),
             "end_date": pd.Timestamp(c.end_date) if c.end_date else pd.Timestamp.max} for c in cycles]


def analysis_input(db: Session, athlete_id: str) -> tuple[list[dict], list[dict], str]:
    """Session records, cycle definitions and a hash of both (same hash = same fit)."""
    records = [session_record(s) for s in load_sessions(db, athlete_id)]
    cycles = cycle_definitions(db, athlete_id)
    model_input = {
        "model": MODEL_VERSION,  # a new model version never reuses an old fit
        "sessions": [{k: v for k, v in r.items() if k not in ("id", "notes", "source")} for r in records],
        "cycles": [{"label": c["label"], "start": str(c["start_date"]), "end": str(c["end_date"])} for c in cycles],
    }
    digest = hashlib.sha256(json.dumps(model_input, sort_keys=True, default=str).encode()).hexdigest()
    return records, cycles, digest


def enqueue_outdated(db: Session) -> int:
    """Queue a fit for every athlete whose latest analysis was made by another model version."""
    from .models import User
    count = 0
    for athlete_id in db.scalars(select(ModelRun.athlete_id).where(ModelRun.status == "done").distinct()):
        if db.get(User, athlete_id) is None:
            continue
        latest = db.scalar(select(ModelRun).where(ModelRun.athlete_id == athlete_id, ModelRun.status == "done")
                           .order_by(ModelRun.finished_at.desc()).limit(1))
        if (latest.summary or {}).get("model_version") != MODEL_VERSION:
            enqueue_fit(db, athlete_id)
            count += 1
    return count


def enqueue_fit(db: Session, athlete_id: str) -> ModelRun:
    """Queue a fit unless one is already waiting (a running one may predate the change)."""
    queued = db.scalar(select(ModelRun).where(ModelRun.athlete_id == athlete_id, ModelRun.status == "queued"))
    if queued is not None:
        return queued
    run = ModelRun(athlete_id=athlete_id, status="queued")
    db.add(run)
    db.flush()
    return run


def latest_runs(db: Session, athlete_id: str) -> tuple[ModelRun | None, ModelRun | None]:
    """(newest finished run, newest queued/running run)."""
    done = db.scalar(select(ModelRun).where(ModelRun.athlete_id == athlete_id, ModelRun.status == "done")
                     .order_by(ModelRun.finished_at.desc()).limit(1))
    pending = db.scalar(select(ModelRun).where(ModelRun.athlete_id == athlete_id,
                                               ModelRun.status.in_(("queued", "running")))
                        .order_by(ModelRun.created_at.desc()).limit(1))
    return done, pending


DEFAULT_FIT_SECONDS = 480  # a full fit on the server (2 vCPU, one fit at a time), December 2026


def _aware(value: dt.datetime) -> dt.datetime:
    return value if value.tzinfo else value.replace(tzinfo=dt.timezone.utc)


def typical_fit_seconds(db: Session, athlete_id: str) -> float:
    """Median duration of the athlete's last real fits (more data takes longer), else of anyone's, else a default.
    Runs under 20 s reused an earlier result and say nothing about the time."""
    def durations(*where) -> list[float]:
        runs = db.scalars(select(ModelRun).where(ModelRun.status == "done", ModelRun.started_at.is_not(None),
                                                 ModelRun.finished_at.is_not(None), *where)
                          .order_by(ModelRun.finished_at.desc()).limit(20))
        out = [(_aware(r.finished_at) - _aware(r.started_at)).total_seconds() for r in runs]
        return [d for d in out if d >= 20]
    for found in (durations(ModelRun.athlete_id == athlete_id)[:5], durations()):
        if found:
            return sorted(found)[len(found) // 2]
    return DEFAULT_FIT_SECONDS


def fit_eta(db: Session, run: ModelRun) -> dict:
    """How long a queued or running fit will take: its own expected duration, how many fits run before it (the
    worker does one at a time, oldest first) and roughly how long those take."""
    now = utcnow()
    expected = typical_fit_seconds(db, run.athlete_id)
    wait, ahead = 0.0, 0
    if run.status == "queued":
        before = db.scalars(select(ModelRun).where(ModelRun.status.in_(("queued", "running")), ModelRun.id != run.id,
                                                   ModelRun.created_at <= run.created_at))
        for other in before:
            ahead += 1
            other_expected = typical_fit_seconds(db, other.athlete_id)
            elapsed = (now - _aware(other.started_at)).total_seconds() if other.started_at else 0.0
            wait += max(other_expected - elapsed, 30.0)
    return {"expectedSeconds": round(expected), "waitSeconds": round(wait), "ahead": ahead}


def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)
