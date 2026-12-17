"""Sign-up, e-mail confirmation, password reset, data export, account deletion, public config."""
from __future__ import annotations

import datetime as dt
import uuid

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import feedback, mail
from .deps import SESSION_COOKIE, _aware, current_user, db_dep, settings_dep
from .models import AuthSession, CoachLink, Cycle, EmailToken, Feedback, LoginAttempt, ModelRun, Passkey, ResearchSession, Shoe, UsageEvent, User
from .routes_auth import _check_rate_limit, _fail, client_ip, start_session, user_json
from .security import hash_password, new_token, password_problem, token_hash, verify_password
from . import training
from .service import load_sessions, session_record
from .settings import Settings

router = APIRouter(prefix="/api", tags=["account"])

VERIFY_TTL = dt.timedelta(days=3)
RESET_TTL = dt.timedelta(hours=2)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _link(settings: Settings, path: str, token: str) -> str:
    return f"{settings.expected_origin}{path}?token={token}"


def _issue(db: Session, user: User, kind: str, ttl: dt.timedelta) -> str:
    # One live link per kind: older ones stop working.
    db.execute(delete(EmailToken).where(EmailToken.user_id == user.id, EmailToken.kind == kind))
    token = new_token()
    db.add(EmailToken(user_id=user.id, kind=kind, token_hash=token_hash(token), expires_at=_now() + ttl))
    return token


def _redeem(db: Session, kind: str, token: str) -> User:
    entry = db.scalar(select(EmailToken).where(EmailToken.token_hash == token_hash(token), EmailToken.kind == kind))
    if entry is None or entry.used_at is not None or _aware(entry.expires_at) < _now():
        raise HTTPException(status_code=400, detail="This link is invalid or has expired. Please request a new one.")
    entry.used_at = _now()
    return db.get(User, entry.user_id)


def _send_verification(background: BackgroundTasks, db: Session, settings: Settings, user: User,
                       invite: str | None = None) -> None:
    token = _issue(db, user, "verify", VERIFY_TTL)
    # A coach invite opened before signing up travels in the link, so it also works when the mail is opened
    # on another device; the app accepts it right after the confirmation.
    link = _link(settings, "/verify", token) + (f"&invite={invite}" if invite else "")
    background.add_task(mail.send, settings, user.email, "Confirm your e-mail address",
                        "Hi,\n\nplease confirm your e-mail address for the Lactate app:\n\n"
                        f"{link}\n\nThe link is valid for 3 days. "
                        "If you didn't sign up, ignore this mail; nothing happens without the confirmation.")


# ---------- public ----------

@router.get("/config")
def config(settings: Settings = Depends(settings_dep)):
    return {
        "registrationOpen": settings.registration_open,
        "operator": {"name": settings.operator_name, "address": [a.strip() for a in settings.operator_address.split("|") if a.strip()],
                     "email": settings.operator_email} if settings.operator_configured else None,
        "mailProvider": settings.mail_provider or None,
        "strava": strava_status(settings),
    }


def strava_status(settings: Settings, connected: int = 0) -> dict:
    """pending: no Strava app yet (watch files only); open: spots left; full: Strava's athlete limit is reached."""
    if not settings.strava_client_id:
        return {"status": "pending", "used": 0, "capacity": settings.strava_capacity}
    status = "full" if connected >= settings.strava_capacity else "open"
    return {"status": status, "used": connected, "capacity": settings.strava_capacity}


class RegisterIn(BaseModel):
    email: str = Field(min_length=3, max_length=320, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    password: str = Field(max_length=256)
    displayName: str = Field(default="", max_length=100)
    units: str = Field(default="km", pattern="^(km|mi)$")
    acceptPrivacy: bool
    invite: str | None = Field(default=None, max_length=200, pattern=r"^[\w-]+$")


@router.post("/auth/register", status_code=202)
def register(body: RegisterIn, request: Request, background: BackgroundTasks, db: Session = Depends(db_dep),
             settings: Settings = Depends(settings_dep)):
    if not settings.registration_open:
        raise HTTPException(status_code=403, detail="Sign-up is not open.")
    if not body.acceptPrivacy:
        raise HTTPException(status_code=400, detail="Please read and accept the privacy policy.")
    if problem := password_problem(body.password, body.email, body.displayName or ""):
        raise HTTPException(status_code=400, detail=problem)
    ip = client_ip(request)
    _check_rate_limit(db, ip)
    db.add(LoginAttempt(ip=ip))  # every sign-up counts towards the per-IP limit
    email = body.email.strip().lower()
    existing = db.scalar(select(User).where(User.email == email))
    if existing is None:
        user = User(email=email, display_name=body.displayName.strip(), units=body.units,
                    password_hash=hash_password(body.password))
        db.add(user)
        db.flush()
        _send_verification(background, db, settings, user, body.invite)
    elif existing.email_verified_at is None:
        _send_verification(background, db, settings, existing, body.invite)
    else:
        # Same answer either way, so the form doesn't reveal who has an account.
        invite = (f"\n\nTo accept the coach invite you opened, sign in and then open:\n\n"
                  f"{_link(settings, '/coach-invite', body.invite)}") if body.invite else ""
        background.add_task(mail.send, settings, email, "You already have an account",
                            "Hi,\n\nsomeone (probably you) tried to sign up with this address, but it already has an "
                            f"account. Sign in at {settings.expected_origin}/ or reset your password there.{invite}")
    return {"ok": True}


class TokenIn(BaseModel):
    token: str = Field(max_length=200)


@router.post("/auth/verify")
def verify(body: TokenIn, request: Request, response: Response, db: Session = Depends(db_dep),
           settings: Settings = Depends(settings_dep)):
    user = _redeem(db, "verify", body.token)
    if user.email_verified_at is None:
        user.email_verified_at = _now()
    start_session(db, response, request, settings, user)
    return {"user": user_json(user)}


class EmailIn(BaseModel):
    email: str = Field(max_length=320)


@router.post("/auth/resend-verification", status_code=202)
def resend(body: EmailIn, request: Request, background: BackgroundTasks, db: Session = Depends(db_dep),
           settings: Settings = Depends(settings_dep)):
    ip = client_ip(request)
    _check_rate_limit(db, ip)
    db.add(LoginAttempt(ip=ip))
    user = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if user is not None and user.email_verified_at is None:
        _send_verification(background, db, settings, user)
    return {"ok": True}


@router.post("/auth/forgot", status_code=202)
def forgot(body: EmailIn, request: Request, background: BackgroundTasks, db: Session = Depends(db_dep),
           settings: Settings = Depends(settings_dep)):
    ip = client_ip(request)
    _check_rate_limit(db, ip)
    db.add(LoginAttempt(ip=ip))
    user = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if user is not None:
        token = _issue(db, user, "reset", RESET_TTL)
        background.add_task(mail.send, settings, user.email, "Reset your password",
                            "Hi,\n\nto choose a new password for the Lactate app, open:\n\n"
                            f"{_link(settings, '/reset', token)}\n\nThe link is valid for 2 hours. If you didn't ask "
                            "for this, ignore this mail; your password stays the same.")
    return {"ok": True}


class ResetIn(BaseModel):
    token: str = Field(max_length=200)
    password: str = Field(max_length=256)


@router.post("/auth/reset")
def reset(body: ResetIn, request: Request, response: Response, db: Session = Depends(db_dep),
          settings: Settings = Depends(settings_dep)):
    if problem := password_problem(body.password):
        raise HTTPException(status_code=400, detail=problem)
    user = _redeem(db, "reset", body.token)
    # Checked again with the name and address once the account is known; an error rolls back, the link stays valid.
    if problem := password_problem(body.password, user.email, user.display_name):
        raise HTTPException(status_code=400, detail=problem)
    user.password_hash = hash_password(body.password)
    user.email_verified_at = user.email_verified_at or _now()  # the mail arrived, so the address works
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id))
    start_session(db, response, request, settings, user)
    return {"user": user_json(user)}


# ---------- own data ----------

@router.get("/auth/export")
def export(user: User = Depends(current_user), db: Session = Depends(db_dep)):
    """Everything stored about the user, as JSON (GDPR Art. 15 and 20)."""
    def iso(v):
        return _aware(v).isoformat() if v else None

    links = db.scalars(select(CoachLink).where((CoachLink.coach_id == user.id) | (CoachLink.athlete_id == user.id))).all()
    names = {u.id: u.email for u in db.scalars(select(User).where(
        User.id.in_({l.coach_id for l in links} | {l.athlete_id for l in links}))).all()}
    latest = db.scalar(select(ModelRun).where(ModelRun.athlete_id == user.id, ModelRun.status == "done")
                       .order_by(ModelRun.finished_at.desc()).limit(1))
    data = {
        "exported_at": _now().isoformat(),
        "account": {"email": user.email, "display_name": user.display_name, "units": user.units,
                    "created_at": iso(user.created_at), "email_verified_at": iso(user.email_verified_at),
                    "health_data_consent_at": iso(user.health_data_consent_at)},
        "passkeys": [{"name": k.name, "created_at": iso(k.created_at), "last_used_at": iso(k.last_used_at)}
                     for k in db.scalars(select(Passkey).where(Passkey.user_id == user.id)).all()],
        "sessions": [session_record(s) for s in load_sessions(db, user.id)],
        "shoes": [{"name": s.name, "retired": s.retired} for s in db.scalars(select(Shoe).where(Shoe.athlete_id == user.id)).all()],
        "cycles": [{"label": c.label, "start_date": c.start_date.isoformat(), "end_date": c.end_date.isoformat() if c.end_date else None}
                   for c in db.scalars(select(Cycle).where(Cycle.athlete_id == user.id)).all()],
        "training_phases": [training.phase_json(p) for p in training.load_phases(db, user.id)],
        "training_days": [{"date": d.date.isoformat(), "run_km": d.run_km, "run_min": d.run_min, "runs": d.runs,
                           "easy_m": d.easy_m, "easy_beats": d.easy_beats, "workouts": d.workouts, "rated": d.rated}
                          for d in training.load_days(db, user.id)],
        "coach_links": [{"coach": names.get(l.coach_id), "athlete": names.get(l.athlete_id), "status": l.status,
                         "created_at": iso(l.created_at)} for l in links],
        "feedback": [{"category": f.category, "message": f.message, "expected": f.expected, "page": f.page, "panel": f.panel,
                      "contact_ok": f.contact_ok, "created_at": iso(f.created_at)}
                     for f in db.scalars(select(Feedback).where(Feedback.user_id == user.id).order_by(Feedback.created_at)).all()],
        "usage_statistics": [{"at": iso(e.at), "kind": e.kind, "name": e.name, "device": e.device, "browser": e.browser,
                              "os": e.os, "language": e.lang, "time_zone": e.tz, "referrer": e.referrer}
                             for e in db.scalars(select(UsageEvent).where(UsageEvent.user_id == user.id)
                                                 .order_by(UsageEvent.at)).all()],
        "latest_analysis": latest.summary if latest else None,
    }
    return JSONResponse(data, headers={"Content-Disposition": 'attachment; filename="lactate-export.json"'})


class DeleteIn(BaseModel):
    password: str = Field(max_length=256)
    donateForResearch: bool = False


# Kept in a research copy: what a session says about training and lactate, nothing about who or when exactly.
RESEARCH_DROP = ("id", "date", "strava_activity_id", "notes", "source")


def donate(db: Session, user: User) -> int:
    donor = str(uuid.uuid4())
    sessions = load_sessions(db, user.id)
    for i, ts in enumerate(sorted(sessions, key=lambda t: (t.date, t.period)), start=1):
        record = session_record(ts)
        db.add(ResearchSession(donor_id=donor, sequence=i, month=record["date"][:7],
                               data={k: v for k, v in record.items() if k not in RESEARCH_DROP}))
    return len(sessions)


@router.post("/auth/delete-account")
def delete_account(body: DeleteIn, request: Request, response: Response, background: BackgroundTasks,
                   user: User = Depends(current_user), db: Session = Depends(db_dep),
                   settings: Settings = Depends(settings_dep)):
    """Deletes the account and everything that belongs to it (sessions, analyses, coach links).
    With donateForResearch, an anonymous copy of the sessions is kept first (see ResearchSession)."""
    if not verify_password(user.password_hash, body.password):
        raise _fail(db, client_ip(request), "The password is wrong.")
    if body.donateForResearch:
        donate(db, user)
    # Copies of the user's feedback on the GitHub board go as well.
    copies = [i for i in db.scalars(select(Feedback.github_item_id).where(Feedback.user_id == user.id)).all() if i]
    if copies:
        background.add_task(feedback.remove_copies, settings, copies)
    db.delete(user)
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}
