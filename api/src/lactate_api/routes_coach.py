"""Coaches: who may read whose data.

Two ways to connect, both need the athlete's say:
- The athlete creates an invite link and gives it to the coach; opening it (signed in) connects them.
- The coach asks by e-mail address; the athlete accepts or declines in the app.
Either side can end the connection at any time. Coaches only read, never edit."""
from __future__ import annotations

import datetime as dt

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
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


@router.get("/links")
def links(user: User = Depends(current_user), db: Session = Depends(db_dep)):
    rows = db.scalars(select(CoachLink).where((CoachLink.coach_id == user.id) | (CoachLink.athlete_id == user.id))
                      .order_by(CoachLink.created_at)).all()
    people = {u.id: u for u in db.scalars(select(User).where(User.id.in_({r.coach_id for r in rows} | {r.athlete_id for r in rows}))).all()}
    def item(link: CoachLink, other: User) -> dict:
        return {"id": link.id, "status": link.status, "name": _name(other), "email": other.email,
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
        status = (run.summary or {}).get("status", {}) if run else {}
        out.append({
            "id": a.id, "name": _name(a), "lastSession": last.isoformat() if last else None,
            "headline": (run.summary or {}).get("headline") if run else None,
            "current": status.get("current"), "comparisons": status.get("comparisons", []),
        })
    return {"athletes": sorted(out, key=lambda x: x["name"].lower())}
