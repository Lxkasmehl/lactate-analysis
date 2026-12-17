"""Usage statistics for the operator: page views from the browser, actions from the API.

Privacy by construction (see the privacy page): no cookies, no third party, no IP address or user agent stored.
A visitor is counted per day by a hash of IP address and user agent with a salt that is replaced every day (the old
salt is deleted), so visits can be counted but not followed from one day to the next. Events of signed-in users
carry the account and are deleted with it. Everything is deleted after RETENTION.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import logging
import queue
import re
import secrets
import threading
import time
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, FastAPI, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from .db import get_sessionmaker
from .deps import SESSION_COOKIE, db_dep, optional_user, settings_dep
from .models import AnalyticsSalt, AuthSession, UsageEvent, User
from .security import token_hash
from .settings import Settings

log = logging.getLogger("lactate.analytics")
router = APIRouter(prefix="/api", tags=["analytics"])

RETENTION = dt.timedelta(days=365)
MAX_EVENTS_PER_VISITOR_DAY = 3000  # a runaway script must not fill the table
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
# Calls that are not worth counting as actions (or are counted elsewhere).
SKIP_ACTIONS = re.compile(r"^/api/(t|auth/passkeys/(login|register)/options|health)$")
BOTS = re.compile(r"bot|crawl|spider|slurp|preview|monitor|uptime|curl|wget|python|httpx|go-http|java/|headless"
                  r"|lighthouse|facebookexternalhit|embedly|scan", re.I)
ID_SEGMENT = re.compile(r"/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)(?=/|$)", re.I)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


# ---------- what is stored ----------

def normalize_path(path: str) -> str:
    """Page path without query, fragment or ids: tokens in links (/verify?token=...) never reach the table."""
    path = urlsplit(path or "/").path or "/"
    path = ID_SEGMENT.sub("/:id", path)
    if len(path) > 1:
        path = path.rstrip("/")
    return path[:200]


def parse_agent(ua: str) -> tuple[str, str, str]:
    """(device, browser, os) from a user agent; the user agent itself is not kept."""
    s = ua or ""
    if re.search(r"iPad|Tablet|Android(?!.*Mobile)", s):
        device = "tablet"
    elif re.search(r"Mobi|iPhone|Android", s):
        device = "phone"
    else:
        device = "desktop"
    if "Edg/" in s or "EdgiOS" in s or "EdgA/" in s:
        browser = "Edge"
    elif "OPR/" in s or "Opera" in s:
        browser = "Opera"
    elif "SamsungBrowser" in s:
        browser = "Samsung"
    elif "Firefox/" in s or "FxiOS" in s:
        browser = "Firefox"
    elif "Chrome/" in s or "CriOS" in s:
        browser = "Chrome"
    elif "Safari/" in s:
        browser = "Safari"
    else:
        browser = "Other"
    if re.search(r"iPhone|iPad|iPod", s):
        os_name = "iOS"
    elif "Android" in s:
        os_name = "Android"
    elif "Windows" in s:
        os_name = "Windows"
    elif "Mac OS X" in s or "Macintosh" in s:
        os_name = "macOS"
    elif "CrOS" in s:
        os_name = "ChromeOS"
    elif "Linux" in s:
        os_name = "Linux"
    else:
        os_name = "Other"
    return device, browser, os_name


def referrer_host(referrer: str, own_host: str) -> str:
    try:
        host = (urlsplit(referrer).hostname or "").lower()
    except ValueError:
        return ""
    host = host.removeprefix("www.")
    if not host or host == own_host.lower().removeprefix("www."):
        return ""
    return host[:200]


_salt_lock = threading.Lock()
_salt_cache: dict[str, tuple[dt.date, str]] = {}
_counts: dict[tuple[dt.date, str], int] = {}


def daily_salt(db: Session, url: str) -> str:
    """Today's salt (UTC day). Creating it deletes older salts and events past RETENTION."""
    today = _now().date()
    with _salt_lock:
        cached = _salt_cache.get(url)
        if cached and cached[0] == today:
            return cached[1]
        row = db.get(AnalyticsSalt, today)
        if row is None:
            row = AnalyticsSalt(day=today, salt=secrets.token_hex(32))
            db.add(row)
            db.execute(delete(AnalyticsSalt).where(AnalyticsSalt.day < today))
            db.execute(delete(UsageEvent).where(UsageEvent.at < _now() - RETENTION))
            db.commit()
        _salt_cache[url] = (today, row.salt)
        for key in [k for k in _counts if k[0] != today]:
            del _counts[key]
        return row.salt


def visitor_hash(salt: str, ip: str, ua: str) -> str:
    return hashlib.sha256(f"{salt}|{ip}|{ua}".encode()).hexdigest()[:16]


def _over_limit(visitor: str) -> bool:
    key = (_now().date(), visitor)
    _counts[key] = _counts.get(key, 0) + 1
    return _counts[key] > MAX_EVENTS_PER_VISITOR_DAY


def _client_ip(request: Request) -> str:
    from .routes_auth import client_ip
    return client_ip(request)


def _scope(path_params: dict, user_id: str | None) -> str:
    athlete = path_params.get("athlete_id")
    if not athlete:
        return ""
    return "own" if athlete == user_id else "coach"


# ---------- page views from the browser ----------

class ViewIn(BaseModel):
    path: str = Field(max_length=2000)
    referrer: str = Field(default="", max_length=2000)
    lang: str = Field(default="", max_length=35)
    tz: str = Field(default="", max_length=60)
    width: int | None = Field(default=None, ge=0, le=20000)


@router.post("/t", status_code=204)
def track_view(body: ViewIn, request: Request, db: Session = Depends(db_dep),
               settings: Settings = Depends(settings_dep), user: User | None = Depends(optional_user)):
    ua = request.headers.get("user-agent", "")
    if not ua or BOTS.search(ua):
        return Response(status_code=204)
    visitor = visitor_hash(daily_salt(db, settings.database_url), _client_ip(request), ua)
    if _over_limit(visitor):
        return Response(status_code=204)
    device, browser, os_name = parse_agent(ua)
    path = normalize_path(body.path)
    scope = ("own" if user else "") if not path.startswith("/athletes/:id") else "coach"
    db.add(UsageEvent(kind="view", name=path, user_id=user.id if user else None, visitor=visitor, scope=scope,
                      referrer=referrer_host(body.referrer, settings.rp_id), device=device, browser=browser,
                      os=os_name, lang=body.lang.split("-")[0].lower()[:10], tz=body.tz[:50],
                      props={"w": body.width} if body.width else None))
    return Response(status_code=204)


# ---------- actions: every successful change through the API ----------
# The middleware runs before the request's own transaction is committed (a sign-in's session row isn't visible yet),
# so actions are written by a background thread a moment later.

ACTION_DELAY = 1.0  # seconds
_queue: queue.Queue = queue.Queue()
_thread: threading.Thread | None = None
_thread_lock = threading.Lock()


def _user_for_token(db: Session, token: str | None) -> str | None:
    if not token:
        return None
    auth = db.scalar(select(AuthSession).where(AuthSession.token_hash == token_hash(token)))
    return auth.user_id if auth and db.get(User, auth.user_id) is not None else None


def record_action(url: str, item: dict) -> bool:
    """False when the request's sign-in isn't visible yet (its transaction still open): try again a bit later."""
    with get_sessionmaker(url)() as db:
        user_id = _user_for_token(db, item["token"])
        if item["token"] and user_id is None and item.setdefault("tries", 0) < 5 and item["status"] < 300 \
                and not item["name"].endswith(("/logout", "/delete-account")):
            item["tries"] += 1
            return False
        visitor = visitor_hash(daily_salt(db, url), item["ip"], item["ua"])
        if _over_limit(visitor):
            return True
        device, browser, os_name = parse_agent(item["ua"])
        db.add(UsageEvent(at=item["at"], kind="action", name=item["name"], user_id=user_id, visitor=visitor,
                          scope=_scope(item["params"], user_id), device=device, browser=browser, os=os_name,
                          props={"status": item["status"]}))
        db.commit()
        return True


def _drain(wait: bool) -> None:
    while True:
        try:
            due, url, item = _queue.get(block=wait)
        except queue.Empty:
            return
        try:
            if wait and (pause := due - time.monotonic()) > 0:
                time.sleep(pause)
            if not record_action(url, item):
                _queue.put((time.monotonic() + 0.3, url, item))
                if not wait:
                    time.sleep(0.3)
        except Exception:  # noqa: BLE001 - statistics must never break anything
            log.exception("could not record an action")
        finally:
            _queue.task_done()


def _ensure_thread() -> None:
    global _thread
    with _thread_lock:
        if _thread is None or not _thread.is_alive():
            _thread = threading.Thread(target=_drain, args=(True,), name="analytics", daemon=True)
            _thread.start()


def flush() -> None:
    """Write queued actions now (tests, shutdown)."""
    _queue.join()


def _session_token(request: Request, set_cookies: list[str]) -> str | None:
    for header in set_cookies:  # a sign-in sets the cookie only on the response
        if header.startswith(f"{SESSION_COOKIE}="):
            return header.split(";", 1)[0].split("=", 1)[1].strip('"') or None
    return request.cookies.get(SESSION_COOKIE)


def install(app: FastAPI, settings: Settings) -> None:
    app.include_router(router)

    @app.middleware("http")
    async def count_actions(request: Request, call_next):
        response = await call_next(request)
        path = request.url.path
        if (request.method in UNSAFE_METHODS or path == "/api/auth/export") and path.startswith("/api/") \
                and response.status_code < 400 and not SKIP_ACTIONS.match(path):
            try:
                route = getattr(request.scope.get("route"), "path", None) or normalize_path(path)
                item = {"at": _now(), "name": f"{request.method} {route}"[:200], "status": response.status_code,
                        "params": dict(request.scope.get("path_params") or {}),
                        "token": _session_token(request, response.headers.getlist("set-cookie")),
                        "ip": _client_ip(request), "ua": request.headers.get("user-agent", "")}
                if not BOTS.search(item["ua"] or "bot"):
                    _ensure_thread()
                    _queue.put((time.monotonic() + ACTION_DELAY, settings.database_url, item))
            except Exception:  # noqa: BLE001
                log.exception("could not queue an action")
        return response
