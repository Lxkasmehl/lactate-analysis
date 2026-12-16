"""Endpoints for other services in the Docker network (Caddy blocks /internal/* from outside).

Authenticated with a bearer token whose SHA-256 is LACTATE_INTERNAL_TOKEN_HASH; without it they don't exist."""
from __future__ import annotations

import hmac

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from .deps import db_dep, settings_dep
from .models import TrainingSession, User
from .schemas import SessionIn
from .security import token_hash
from .service import apply_session, enqueue_fit, session_record
from .settings import Settings

router = APIRouter(prefix="/internal", tags=["internal"], include_in_schema=False)


def service_auth(authorization: str = Header(default=""), settings: Settings = Depends(settings_dep)) -> None:
    expected = settings.internal_token_hash
    token = authorization.removeprefix("Bearer ").strip()
    if not expected or not token or not hmac.compare_digest(token_hash(token), expected):
        raise HTTPException(status_code=404, detail="Not found.")


class WorkoutIn(BaseModel):
    athlete_email: str = Field(max_length=320)
    session: SessionIn


@router.post("/workouts", dependencies=[Depends(service_auth)])
def upsert_workout(body: WorkoutIn, db: Session = Depends(db_dep)):
    """Create or replace a whole workout. The same Strava activity (or else the same date and AM/PM) replaces the
    earlier version, so a corrected workout doesn't create a second session."""
    user = db.scalar(select(User).where(User.email == body.athlete_email.strip().lower()))
    if user is None:
        raise HTTPException(status_code=404, detail="No such athlete.")
    data = body.session
    existing = None
    if data.strava_activity_id:
        existing = db.scalar(select(TrainingSession).where(TrainingSession.athlete_id == user.id,
                                                           TrainingSession.strava_activity_id == data.strava_activity_id))
    if existing is None:
        existing = db.scalar(select(TrainingSession).where(TrainingSession.athlete_id == user.id,
                                                           TrainingSession.date == data.date,
                                                           TrainingSession.period == data.period))
    created = existing is None
    try:
        ts = apply_session(db, user.id, data, source="bot", existing=existing)
        if existing is not None:
            ts.source = "bot"
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail=f"There is already a {data.period} session on {data.date}.") from exc
    enqueue_fit(db, user.id)
    return {"session": session_record(ts), "created": created}
