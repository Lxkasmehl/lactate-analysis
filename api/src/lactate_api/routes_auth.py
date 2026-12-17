"""Sign-in: e-mail + password, passkeys (WebAuthn), sign-out, account."""
from __future__ import annotations

import datetime as dt
import json
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session
from webauthn import (generate_authentication_options, generate_registration_options, options_to_json,
                      verify_authentication_response, verify_registration_response)
from webauthn.helpers import base64url_to_bytes
from webauthn.helpers.structs import (AuthenticatorSelectionCriteria, PublicKeyCredentialDescriptor,
                                      ResidentKeyRequirement, UserVerificationRequirement)

from .deps import SESSION_COOKIE, _aware, current_user, db_dep, settings_dep
from .models import AuthChallenge, AuthSession, LoginAttempt, Passkey, User
from .security import hash_password, needs_rehash, new_token, password_problem, token_hash, verify_password
from .settings import Settings

router = APIRouter(prefix="/api/auth", tags=["auth"])

MAX_FAILED_LOGINS = 10
FAILED_LOGIN_WINDOW = dt.timedelta(minutes=15)
CHALLENGE_TTL = dt.timedelta(minutes=5)
CHALLENGE_COOKIE = "lactate_pk"


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def client_ip(request: Request) -> str:
    # Caddy sets X-Forwarded-For; the API is only reachable through it.
    forwarded = request.headers.get("x-forwarded-for", "")
    return (forwarded.split(",")[0].strip() or (request.client.host if request.client else "")) or "unknown"


def user_json(user: User) -> dict:
    return {
        "id": user.id, "email": user.email, "displayName": user.display_name, "units": user.units,
        "healthDataConsent": user.health_data_consent_at is not None, "isAdmin": user.is_admin,
    }


def _check_rate_limit(db: Session, ip: str) -> None:
    since = _now() - FAILED_LOGIN_WINDOW
    db.execute(delete(LoginAttempt).where(LoginAttempt.at < since))
    count = db.scalar(select(func.count()).select_from(LoginAttempt).where(LoginAttempt.ip == ip,
                                                                           LoginAttempt.at >= since))
    if count >= MAX_FAILED_LOGINS:
        raise HTTPException(status_code=429, detail="Too many attempts. Please wait a few minutes.")


def _fail(db: Session, ip: str, detail: str) -> HTTPException:
    db.add(LoginAttempt(ip=ip))
    db.commit()
    return HTTPException(status_code=401, detail=detail)


def start_session(db: Session, response: Response, request: Request, settings: Settings, user: User) -> None:
    token = new_token()
    db.add(AuthSession(user_id=user.id, token_hash=token_hash(token),
                       expires_at=_now() + dt.timedelta(days=settings.session_days),
                       user_agent=(request.headers.get("user-agent") or "")[:300]))
    response.set_cookie(SESSION_COOKIE, token, max_age=settings.session_days * 86400, httponly=True,
                        secure=settings.secure_cookies, samesite="lax", path="/")


# ---------- password ----------

class LoginIn(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(max_length=256)


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(db_dep),
          settings: Settings = Depends(settings_dep)):
    ip = client_ip(request)
    _check_rate_limit(db, ip)
    user = db.scalar(select(User).where(User.email == body.email.strip().lower()))
    if not verify_password(user.password_hash if user else None, body.password):
        raise _fail(db, ip, "E-mail or password is wrong.")
    if user.email_verified_at is None:
        raise HTTPException(status_code=403, detail="unverified")
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(body.password)
    start_session(db, response, request, settings, user)
    return {"user": user_json(user)}


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(db_dep)):
    token = request.cookies.get(SESSION_COOKIE)
    if token:
        db.execute(delete(AuthSession).where(AuthSession.token_hash == token_hash(token)))
    response.delete_cookie(SESSION_COOKIE, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return {"user": user_json(user)}


class AccountIn(BaseModel):
    displayName: str | None = Field(default=None, max_length=100)
    units: str | None = Field(default=None, pattern="^(km|mi)$")
    healthDataConsent: bool | None = None


@router.patch("/me")
def update_me(body: AccountIn, user: User = Depends(current_user), db: Session = Depends(db_dep)):
    if body.displayName is not None:
        user.display_name = body.displayName.strip()
    if body.units is not None:
        user.units = body.units
    if body.healthDataConsent is True and user.health_data_consent_at is None:
        user.health_data_consent_at = _now()
    db.add(user)
    return {"user": user_json(user)}


class PasswordIn(BaseModel):
    current: str = Field(default="", max_length=256)
    new: str = Field(max_length=256)


@router.post("/password")
def change_password(body: PasswordIn, request: Request, user: User = Depends(current_user),
                    db: Session = Depends(db_dep)):
    if user.password_hash and not verify_password(user.password_hash, body.current):
        raise _fail(db, client_ip(request), "The current password is wrong.")
    problem = password_problem(body.new, user.email, user.display_name)
    if problem:
        raise HTTPException(status_code=400, detail=problem)
    user.password_hash = hash_password(body.new)
    # Sign out every other device.
    keep = getattr(request.state, "auth_session_id", None)
    db.execute(delete(AuthSession).where(AuthSession.user_id == user.id, AuthSession.id != keep))
    return {"ok": True}


# ---------- passkeys ----------

def _remember_challenge(db: Session, response: Response, settings: Settings, kind: str, challenge: bytes,
                        user_id: str | None = None) -> None:
    db.execute(delete(AuthChallenge).where(AuthChallenge.expires_at < _now()))
    key = secrets.token_urlsafe(24)
    db.add(AuthChallenge(id=key, kind=kind, challenge=challenge, user_id=user_id, expires_at=_now() + CHALLENGE_TTL))
    response.set_cookie(CHALLENGE_COOKIE, key, max_age=int(CHALLENGE_TTL.total_seconds()), httponly=True,
                        secure=settings.secure_cookies, samesite="strict", path="/api/auth/passkeys")


def _take_challenge(db: Session, request: Request, kind: str) -> AuthChallenge:
    entry = db.get(AuthChallenge, request.cookies.get(CHALLENGE_COOKIE) or "")
    if entry is None or entry.kind != kind or _aware(entry.expires_at) < _now():
        raise HTTPException(status_code=400, detail="The request expired. Please try again.")
    db.delete(entry)
    return entry


@router.get("/passkeys")
def list_passkeys(user: User = Depends(current_user), db: Session = Depends(db_dep)):
    keys = db.scalars(select(Passkey).where(Passkey.user_id == user.id).order_by(Passkey.created_at)).all()
    return {"passkeys": [{"id": k.id, "name": k.name, "created": _aware(k.created_at).date().isoformat(),
                          "lastUsed": _aware(k.last_used_at).date().isoformat() if k.last_used_at else None}
                         for k in keys]}


@router.post("/passkeys/register/options")
def passkey_register_options(response: Response, user: User = Depends(current_user), db: Session = Depends(db_dep),
                             settings: Settings = Depends(settings_dep)):
    existing = db.scalars(select(Passkey.credential_id).where(Passkey.user_id == user.id)).all()
    options = generate_registration_options(
        rp_id=settings.rp_id, rp_name="Lactate", user_id=user.id.encode(), user_name=user.email,
        user_display_name=user.display_name or user.email,
        exclude_credentials=[PublicKeyCredentialDescriptor(id=c) for c in existing],
        authenticator_selection=AuthenticatorSelectionCriteria(
            resident_key=ResidentKeyRequirement.REQUIRED, user_verification=UserVerificationRequirement.PREFERRED))
    _remember_challenge(db, response, settings, "register", options.challenge, user.id)
    return json.loads(options_to_json(options))


class PasskeyRegisterIn(BaseModel):
    credential: dict
    name: str = Field(default="Passkey", max_length=60)


@router.post("/passkeys/register")
def passkey_register(body: PasskeyRegisterIn, request: Request, user: User = Depends(current_user),
                     db: Session = Depends(db_dep), settings: Settings = Depends(settings_dep)):
    challenge = _take_challenge(db, request, "register")
    if challenge.user_id != user.id:
        raise HTTPException(status_code=400, detail="The request expired. Please try again.")
    try:
        v = verify_registration_response(credential=body.credential, expected_challenge=challenge.challenge,
                                         expected_rp_id=settings.rp_id, expected_origin=settings.expected_origin)
    except Exception as exc:  # noqa: BLE001 - library raises various types
        raise HTTPException(status_code=400, detail=f"Passkey not accepted: {exc}") from exc
    if db.scalar(select(Passkey).where(Passkey.credential_id == v.credential_id)) is None:
        db.add(Passkey(user_id=user.id, credential_id=v.credential_id, public_key=v.credential_public_key,
                       sign_count=v.sign_count, name=body.name.strip() or "Passkey", rp_id=settings.rp_id))
    return {"ok": True}


@router.delete("/passkeys/{passkey_id}")
def passkey_delete(passkey_id: str, user: User = Depends(current_user), db: Session = Depends(db_dep)):
    key = db.get(Passkey, passkey_id)
    if key is None or key.user_id != user.id:
        raise HTTPException(status_code=404, detail="Not found.")
    db.delete(key)
    return {"ok": True}


@router.post("/passkeys/login/options")
def passkey_login_options(response: Response, db: Session = Depends(db_dep),
                          settings: Settings = Depends(settings_dep)):
    options = generate_authentication_options(rp_id=settings.rp_id,
                                              user_verification=UserVerificationRequirement.PREFERRED)
    _remember_challenge(db, response, settings, "login", options.challenge)
    return json.loads(options_to_json(options))


class PasskeyLoginIn(BaseModel):
    credential: dict


@router.post("/passkeys/login")
def passkey_login(body: PasskeyLoginIn, request: Request, response: Response, db: Session = Depends(db_dep),
                  settings: Settings = Depends(settings_dep)):
    ip = client_ip(request)
    _check_rate_limit(db, ip)
    challenge = _take_challenge(db, request, "login")
    raw_id = body.credential.get("rawId") or body.credential.get("id") or ""
    try:
        credential_id = base64url_to_bytes(raw_id)
    except Exception:  # noqa: BLE001
        credential_id = b""
    key = db.scalar(select(Passkey).where(Passkey.credential_id == credential_id, Passkey.rp_id == settings.rp_id))
    if key is None:
        raise _fail(db, ip, "Unknown passkey.")
    try:
        v = verify_authentication_response(credential=body.credential, expected_challenge=challenge.challenge,
                                           expected_rp_id=settings.rp_id, expected_origin=settings.expected_origin,
                                           credential_public_key=key.public_key,
                                           credential_current_sign_count=key.sign_count)
    except Exception as exc:  # noqa: BLE001
        raise _fail(db, ip, f"Passkey not accepted: {exc}") from exc
    key.sign_count = v.new_sign_count
    key.last_used_at = _now()
    user = db.get(User, key.user_id)
    start_session(db, response, request, settings, user)
    response.delete_cookie(CHALLENGE_COOKIE, path="/api/auth/passkeys")
    return {"user": user_json(user)}


__all__ = ["router", "start_session", "user_json"]
