"""Request dependencies: database session, current user, access to an athlete's data."""
from __future__ import annotations

import datetime as dt
from collections.abc import Iterator

from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import session_scope
from .models import AuthSession, CoachLink, User
from .security import token_hash
from .settings import Settings, get_settings

SESSION_COOKIE = "lactate_session"


def settings_dep(request: Request) -> Settings:
    return request.app.state.settings


def db_dep(settings: Settings = Depends(settings_dep)) -> Iterator[Session]:
    yield from session_scope(settings.database_url)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _aware(value: dt.datetime) -> dt.datetime:
    # SQLite returns naive datetimes; they are stored as UTC.
    return value if value.tzinfo else value.replace(tzinfo=dt.timezone.utc)


def optional_user(request: Request, db: Session = Depends(db_dep)) -> User | None:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    auth = db.scalar(select(AuthSession).where(AuthSession.token_hash == token_hash(token)))
    if auth is None or _aware(auth.expires_at) < _now():
        return None
    if (_now() - _aware(auth.last_seen_at)).total_seconds() > 3600:
        auth.last_seen_at = _now()
    request.state.auth_session_id = auth.id
    return db.get(User, auth.user_id)


def current_user(user: User | None = Depends(optional_user)) -> User:
    if user is None:
        raise HTTPException(status_code=401, detail="Please sign in.")
    return user


def can_view(db: Session, user: User, athlete_id: str) -> bool:
    if user.id == athlete_id:
        return True
    link = db.scalar(select(CoachLink).where(CoachLink.coach_id == user.id, CoachLink.athlete_id == athlete_id,
                                             CoachLink.status == "active"))
    return link is not None


def athlete_for_read(athlete_id: str, user: User = Depends(current_user), db: Session = Depends(db_dep)) -> User:
    """The athlete whose data is requested; 404 (not 403) when the user may not see it,
    so other users' ids can't be probed."""
    athlete = db.get(User, athlete_id) if can_view(db, user, athlete_id) else None
    if athlete is None:
        raise HTTPException(status_code=404, detail="Not found.")
    return athlete


def athlete_for_write(athlete_id: str, user: User = Depends(current_user), db: Session = Depends(db_dep)) -> User:
    """Only athletes edit their own data (coaches read)."""
    if user.id != athlete_id:
        managed = db.get(User, athlete_id)
        if managed is not None and managed.managed_by_id == user.id:
            return managed  # a profile the coach keeps for an athlete without an account
        if can_view(db, user, athlete_id):
            raise HTTPException(status_code=403, detail="Only the athlete can change this.")
        raise HTTPException(status_code=404, detail="Not found.")
    if user.health_data_consent_at is None:
        raise HTTPException(status_code=403, detail="Please agree to the processing of your training data first.")
    return user


__all__ = ["SESSION_COOKIE", "athlete_for_read", "athlete_for_write", "can_view", "current_user", "db_dep",
           "get_settings", "optional_user", "settings_dep"]
