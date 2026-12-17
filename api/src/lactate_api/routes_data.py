"""Training data and analysis of one athlete."""
from __future__ import annotations

import datetime as dt

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .deps import athlete_for_read, athlete_for_write, current_user, db_dep
from . import training
from .models import CoachLink, Cycle, ModelRun, Shoe, TrainingPhase, TrainingSession, User
from .schemas import SessionIn
from . import watch
from .service import _aware, apply_session, enqueue_fit, fit_eta, latest_runs, load_sessions, session_json

router = APIRouter(prefix="/api", tags=["data"])


@router.get("/athletes")
def athletes(user: User = Depends(current_user), db: Session = Depends(db_dep)):
    """Athletes whose data the user can open: themselves, then athletes they coach."""
    coached = db.scalars(select(User).join(CoachLink, CoachLink.athlete_id == User.id)
                         .where(CoachLink.coach_id == user.id, CoachLink.status == "active")
                         .order_by(User.display_name)).all()
    return {"athletes": [{"id": a.id, "displayName": a.display_name or a.email, "self": a.id == user.id,
                          "managed": a.managed_by_id == user.id} for a in [user, *coached]]}


# ---------- watch files ----------

@router.post("/athletes/{athlete_id}/watch-file")
async def read_watch_file(request: Request, workout: str | None = None, athlete: User = Depends(athlete_for_write)):
    """Reads a FIT file sent as the raw body and returns what the session form can fill in. Nothing is stored."""
    data = await request.body()
    if not data:
        raise HTTPException(status_code=400, detail="No file received.")
    try:
        return watch.analyze(data, workout)
    except watch.WatchError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc


# ---------- sessions ----------

def _get_session(db: Session, athlete: User, session_id: str) -> TrainingSession:
    ts = db.get(TrainingSession, session_id)
    if ts is None or ts.athlete_id != athlete.id:
        raise HTTPException(status_code=404, detail="Not found.")
    return ts


def _save(db: Session, athlete: User, body: SessionIn, existing: TrainingSession | None = None) -> dict:
    try:
        ts = apply_session(db, athlete.id, body, source="web", existing=existing)
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"There is already a {body.period} session on {body.date}.") from exc
    enqueue_fit(db, athlete.id)
    return {"session": session_json(ts)}


@router.get("/athletes/{athlete_id}/sessions")
def list_sessions(athlete: User = Depends(athlete_for_read), db: Session = Depends(db_dep)):
    return {"sessions": [session_json(s) for s in load_sessions(db, athlete.id)]}


@router.post("/athletes/{athlete_id}/sessions", status_code=201)
def create_session(body: SessionIn, athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    return _save(db, athlete, body)


@router.get("/athletes/{athlete_id}/sessions/{session_id}")
def get_session(session_id: str, athlete: User = Depends(athlete_for_read), db: Session = Depends(db_dep)):
    return {"session": session_json(_get_session(db, athlete, session_id))}


@router.put("/athletes/{athlete_id}/sessions/{session_id}")
def update_session(session_id: str, body: SessionIn, athlete: User = Depends(athlete_for_write),
                   db: Session = Depends(db_dep)):
    return _save(db, athlete, body, _get_session(db, athlete, session_id))


@router.delete("/athletes/{athlete_id}/sessions/{session_id}")
def delete_session(session_id: str, athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    db.delete(_get_session(db, athlete, session_id))
    enqueue_fit(db, athlete.id)
    return {"ok": True}


# ---------- shoes and cycles ----------

@router.get("/athletes/{athlete_id}/shoes")
def list_shoes(athlete: User = Depends(athlete_for_read), db: Session = Depends(db_dep)):
    shoes = db.scalars(select(Shoe).where(Shoe.athlete_id == athlete.id).order_by(Shoe.retired, Shoe.name)).all()
    return {"shoes": [{"id": s.id, "name": s.name, "retired": s.retired} for s in shoes]}


class CycleIn(BaseModel):
    label: str = Field(min_length=1, max_length=100)
    start_date: dt.date
    end_date: dt.date | None = None


def _cycle_json(c: Cycle) -> dict:
    return {"id": c.id, "label": c.label, "start_date": c.start_date.isoformat(),
            "end_date": c.end_date.isoformat() if c.end_date else None}


@router.get("/athletes/{athlete_id}/cycles")
def list_cycles(athlete: User = Depends(athlete_for_read), db: Session = Depends(db_dep)):
    cycles = db.scalars(select(Cycle).where(Cycle.athlete_id == athlete.id).order_by(Cycle.start_date)).all()
    return {"cycles": [_cycle_json(c) for c in cycles]}


@router.post("/athletes/{athlete_id}/cycles", status_code=201)
def create_cycle(body: CycleIn, athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    if body.end_date and body.end_date < body.start_date:
        raise HTTPException(status_code=400, detail="The end is before the start.")
    cycle = Cycle(athlete_id=athlete.id, **body.model_dump())
    db.add(cycle)
    enqueue_fit(db, athlete.id)
    db.flush()
    return {"cycle": _cycle_json(cycle)}


@router.put("/athletes/{athlete_id}/cycles/{cycle_id}")
def update_cycle(cycle_id: str, body: CycleIn, athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    cycle = db.get(Cycle, cycle_id)
    if cycle is None or cycle.athlete_id != athlete.id:
        raise HTTPException(status_code=404, detail="Not found.")
    if body.end_date and body.end_date < body.start_date:
        raise HTTPException(status_code=400, detail="The end is before the start.")
    cycle.label, cycle.start_date, cycle.end_date = body.label, body.start_date, body.end_date
    enqueue_fit(db, athlete.id)
    return {"cycle": _cycle_json(cycle)}


# ---------- breaks and easy-only stretches ----------

class PhaseIn(BaseModel):
    kind: str = Field(pattern="^(break|easy)$")
    start_date: dt.date
    end_date: dt.date | None = None
    note: str = Field(default="", max_length=300)


def _own_phase(db: Session, athlete: User, phase_id: str) -> TrainingPhase:
    phase = db.get(TrainingPhase, phase_id)
    if phase is None or phase.athlete_id != athlete.id:
        raise HTTPException(status_code=404, detail="Not found.")
    if phase.source != "manual":
        raise HTTPException(status_code=400, detail="This one comes from your watch data; add your own entry instead.")
    return phase


def _check_phase(body: PhaseIn) -> None:
    if body.end_date and body.end_date < body.start_date:
        raise HTTPException(status_code=400, detail="The end is before the start.")
    if body.start_date > training.today():
        raise HTTPException(status_code=400, detail="The start is in the future.")


@router.get("/athletes/{athlete_id}/training")
def training_overview(athlete: User = Depends(athlete_for_read), db: Session = Depends(db_dep)):
    """Breaks and easy-only stretches, and running per week where watch data exist."""
    return {"phases": [training.phase_json(p) for p in training.load_phases(db, athlete.id)],
            "weeks": training.weeks_json(db, athlete.id)}


@router.post("/athletes/{athlete_id}/phases", status_code=201)
def create_phase(body: PhaseIn, athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    _check_phase(body)
    phase = TrainingPhase(athlete_id=athlete.id, source="manual", **body.model_dump())
    db.add(phase)
    db.flush()
    return {"phase": training.phase_json(phase)}


@router.put("/athletes/{athlete_id}/phases/{phase_id}")
def update_phase(phase_id: str, body: PhaseIn, athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    _check_phase(body)
    phase = _own_phase(db, athlete, phase_id)
    for key, value in body.model_dump().items():
        setattr(phase, key, value)
    return {"phase": training.phase_json(phase)}


@router.delete("/athletes/{athlete_id}/phases/{phase_id}")
def delete_phase(phase_id: str, athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    db.delete(_own_phase(db, athlete, phase_id))
    return {"ok": True}


@router.delete("/athletes/{athlete_id}/cycles/{cycle_id}")
def delete_cycle(cycle_id: str, athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    cycle = db.get(Cycle, cycle_id)
    if cycle is None or cycle.athlete_id != athlete.id:
        raise HTTPException(status_code=404, detail="Not found.")
    db.delete(cycle)
    enqueue_fit(db, athlete.id)
    return {"ok": True}


# ---------- analysis ----------

def _run_json(run: ModelRun | None) -> dict | None:
    if run is None:
        return None
    # Always with the UTC offset (SQLite drops it), or browsers read the time as local.
    iso = lambda t: _aware(t).isoformat() if t else None  # noqa: E731
    return {"id": run.id, "status": run.status, "createdAt": iso(run.created_at),
            "startedAt": iso(run.started_at), "finishedAt": iso(run.finished_at),
            "error": run.error or None}


@router.get("/athletes/{athlete_id}/analysis")
def analysis(athlete: User = Depends(athlete_for_read), db: Session = Depends(db_dep)):
    done, pending = latest_runs(db, athlete.id)
    failed = db.scalar(select(ModelRun).where(ModelRun.athlete_id == athlete.id, ModelRun.status == "failed")
                       .order_by(ModelRun.finished_at.desc()).limit(1))
    if failed is not None and done is not None and failed.finished_at <= done.finished_at:
        failed = None
    pending_json = _run_json(pending)
    if pending_json is not None:
        pending_json["eta"] = fit_eta(db, pending)
    summary = done.summary if done else None
    return {"summary": summary, "run": _run_json(done), "pending": pending_json, "failed": _run_json(failed),
            # Since the last measurement: computed on every call, so an entered break counts at once (no new fit).
            "correction": training.correction_json(db, athlete.id, summary)}


@router.post("/athletes/{athlete_id}/analysis/refresh", status_code=202)
def refresh(athlete: User = Depends(athlete_for_write), db: Session = Depends(db_dep)):
    return {"pending": _run_json(enqueue_fit(db, athlete.id))}
