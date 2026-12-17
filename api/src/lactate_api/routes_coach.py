"""Coaches: who may read whose data.

Two ways to connect, both need the athlete's say:
- The athlete creates an invite link and gives it to the coach; opening it (signed in) connects them.
- The coach asks by e-mail address; the athlete accepts or declines in the app.
Either side can end the connection at any time. Coaches only read, never edit.

Exception: an athlete without an account of their own. The coach keeps a profile for them (managed athlete),
enters their sessions and may change and delete it. Creating one needs the coach's confirmation that the athlete
agreed; the profile goes away with the coach's account."""
from __future__ import annotations

import datetime as dt
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import mail
from .deps import _aware, current_user, db_dep, settings_dep
from .models import CoachInvite, CoachLink, ModelRun, TrainingSession, User
from .security import new_token, token_hash
from .settings import Settings

router = APIRouter(prefix="/api/coaching", tags=["coaching"])
INVITE_TTL = dt.timedelta(days=7)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _name(u: User) -> str:
    return u.display_name or u.email


MANAGED_DOMAIN = "athletes.invalid"  # reserved top-level domain: these addresses can never receive mail
MAX_MANAGED = 60


class ManagedIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    units: str = Field(default="km", pattern="^(km|mi)$")
    consent: bool = False


class ManagedUpdate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


def _managed(db: Session, coach: User, athlete_id: str) -> User:
    athlete = db.get(User, athlete_id)
    if athlete is None or athlete.managed_by_id != coach.id:
        raise HTTPException(status_code=404, detail="Not found.")
    return athlete


@router.post("/athletes", status_code=201)
def create_managed(body: ManagedIn, user: User = Depends(current_user), db: Session = Depends(db_dep)):
    """An athlete profile the coach keeps and fills in, for someone without an account."""
    if not body.consent:
        raise HTTPException(status_code=400, detail="Please confirm that the athlete agreed to you storing their training data here.")
    count = db.scalar(select(func.count()).select_from(User).where(User.managed_by_id == user.id)) or 0
    if count >= MAX_MANAGED:
        raise HTTPException(status_code=400, detail=f"At most {MAX_MANAGED} athletes without an account per coach.")
    now = _now()
    athlete_id = str(uuid.uuid4())
    athlete = User(id=athlete_id, email=f"managed-{athlete_id}@{MANAGED_DOMAIN}", display_name=body.name.strip(),
                   units=body.units, health_data_consent_at=now, managed_by_id=user.id)
    db.add(athlete)
    db.flush()
    db.add(CoachLink(coach_id=user.id, athlete_id=athlete.id, status="active", accepted_at=now))
    return {"athlete": {"id": athlete.id, "name": athlete.display_name}}


@router.put("/athletes/{athlete_id}")
def rename_managed(athlete_id: str, body: ManagedUpdate, user: User = Depends(current_user), db: Session = Depends(db_dep)):
    athlete = _managed(db, user, athlete_id)
    athlete.display_name = body.name.strip()
    return {"ok": True}


@router.delete("/athletes/{athlete_id}")
def delete_managed(athlete_id: str, user: User = Depends(current_user), db: Session = Depends(db_dep)):
    """Deletes the profile with all its sessions and analyses."""
    db.delete(_managed(db, user, athlete_id))
    return {"ok": True}


@router.get("/links")
def links(user: User = Depends(current_user), db: Session = Depends(db_dep)):
    rows = db.scalars(select(CoachLink).where((CoachLink.coach_id == user.id) | (CoachLink.athlete_id == user.id))
                      .order_by(CoachLink.created_at)).all()
    people = {u.id: u for u in db.scalars(select(User).where(User.id.in_({r.coach_id for r in rows} | {r.athlete_id for r in rows}))).all()}
    def item(link: CoachLink, other: User) -> dict:
        return {"id": link.id, "status": link.status, "name": _name(other),
                "email": "" if other.managed_by_id else other.email, "managed": other.managed_by_id is not None,
                "since": _aware(link.accepted_at or link.created_at).date().isoformat()}
    return {
        "myCoaches": [item(l, people[l.coach_id]) for l in rows if l.athlete_id == user.id],
        "myAthletes": [item(l, people[l.athlete_id]) for l in rows if l.coach_id == user.id],
    }


@router.post("/invites", status_code=201)
def create_invite(user: User = Depends(current_user), db: Session = Depends(db_dep),
                  settings: Settings = Depends(settings_dep)):
    token = new_token()
    db.add(CoachInvite(athlete_id=user.id, token_hash=token_hash(token), expires_at=_now() + INVITE_TTL))
    return {"url": f"{settings.expected_origin}/coach-invite?token={token}", "expiresDays": INVITE_TTL.days}


class TokenIn(BaseModel):
    token: str = Field(max_length=200)


@router.post("/invites/accept")
def accept_invite(body: TokenIn, user: User = Depends(current_user), db: Session = Depends(db_dep)):
    invite = db.scalar(select(CoachInvite).where(CoachInvite.token_hash == token_hash(body.token)))
    if invite is None or invite.used_at is not None or _aware(invite.expires_at) < _now():
        raise HTTPException(status_code=400, detail="This invite link is invalid, used or expired. Ask for a new one.")
    if invite.athlete_id == user.id:
        raise HTTPException(status_code=400, detail="This is your own invite link: send it to your coach.")
    invite.used_at = _now()
    link = db.scalar(select(CoachLink).where(CoachLink.coach_id == user.id, CoachLink.athlete_id == invite.athlete_id))
    if link is None:
        link = CoachLink(coach_id=user.id, athlete_id=invite.athlete_id)
        db.add(link)
    link.status, link.accepted_at = "active", _now()
    athlete = db.get(User, invite.athlete_id)
    return {"athlete": {"id": athlete.id, "name": _name(athlete)}}


class RequestIn(BaseModel):
    email: str = Field(max_length=320)


@router.post("/requests", status_code=202)
def request_access(body: RequestIn, background: BackgroundTasks, user: User = Depends(current_user),
                   db: Session = Depends(db_dep), settings: Settings = Depends(settings_dep)):
    """Coach asks an athlete. Same answer whether or not the address has an account."""
    athlete = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if athlete is not None and athlete.id != user.id:
        link = db.scalar(select(CoachLink).where(CoachLink.coach_id == user.id, CoachLink.athlete_id == athlete.id))
        if link is None:
            db.add(CoachLink(coach_id=user.id, athlete_id=athlete.id, status="pending"))
            background.add_task(mail.send, settings, athlete.email, f"{_name(user)} wants to coach you",
                                f"Hi,\n\n{_name(user)} ({user.email}) asked to see your training data in the Lactate app as "
                                f"your coach. Accept or decline under Account: {settings.expected_origin}/account\n\n"
                                "Nothing is shared until you accept.")
    return {"ok": True}


@router.post("/links/{link_id}/accept")
def accept_request(link_id: str, user: User = Depends(current_user), db: Session = Depends(db_dep)):
    link = db.get(CoachLink, link_id)
    if link is None or link.athlete_id != user.id:
        raise HTTPException(status_code=404, detail="Not found.")
    link.status, link.accepted_at = "active", _now()
    return {"ok": True}


@router.delete("/links/{link_id}")
def end_link(link_id: str, user: User = Depends(current_user), db: Session = Depends(db_dep)):
    """Athlete declines or revokes, or coach stops."""
    link = db.get(CoachLink, link_id)
    if link is None or user.id not in (link.athlete_id, link.coach_id):
        raise HTTPException(status_code=404, detail="Not found.")
    athlete = db.get(User, link.athlete_id)
    if athlete is not None and athlete.managed_by_id == link.coach_id:
        raise HTTPException(status_code=400, detail="This athlete has no account of their own: delete the athlete instead.")
    db.delete(link)
    return {"ok": True}


@router.get("/overview")
def overview(user: User = Depends(current_user), db: Session = Depends(db_dep)):
    """The coach's athletes with their latest numbers."""
    athletes = db.scalars(select(User).join(CoachLink, CoachLink.athlete_id == User.id)
                          .where(CoachLink.coach_id == user.id, CoachLink.status == "active")).all()
    out = []
    for a in athletes:
        last = db.scalar(select(TrainingSession.date).where(TrainingSession.athlete_id == a.id)
                         .order_by(TrainingSession.date.desc()).limit(1))
        run = db.scalar(select(ModelRun).where(ModelRun.athlete_id == a.id, ModelRun.status == "done")
                        .order_by(ModelRun.finished_at.desc()).limit(1))
        summary = (run.summary or {}) if run else {}
        status = summary.get("status", {})
        n_sessions = db.scalar(select(func.count()).select_from(TrainingSession).where(TrainingSession.athlete_id == a.id)) or 0
        hr = summary.get("heart_rate") or {}
        hr_weeks = [w for w in hr.get("trend_at_2", []) if w.get("median") is not None]
        out.append({
            "id": a.id, "name": _name(a), "managed": a.managed_by_id == user.id, "units": a.units,
            "lastSession": last.isoformat() if last else None, "sessions": n_sessions,
            "headline": summary.get("headline"),
            "current": status.get("current"), "comparisons": status.get("comparisons", []),
            "hrAt2": hr_weeks[-1]["median"] if hr_weeks else None,
            "analyzedAt": _aware(run.finished_at).isoformat() if run and run.finished_at else None,
        })
    return {"athletes": sorted(out, key=lambda x: x["name"].lower())}
