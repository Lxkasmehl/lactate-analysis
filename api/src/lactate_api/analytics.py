"""Usage statistics for the operator: page views and events from the browser, actions and timings from the API.

What is stored (see the privacy page): no cookies, no third party, no IP address or user agent. A visitor is counted
per day by a hash of IP address and user agent with a salt that is replaced every day (the old salt is deleted), so
visits can be counted but not followed from one day to the next. Country and city are looked up from the IP address
on our own server (geo.py). Events of signed-in users carry the account and are deleted with it. Events older than
RETENTION are folded into daily totals (usage_daily) and deleted.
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
from collections import defaultdict
from urllib.parse import parse_qs, urlsplit

from fastapi import APIRouter, Depends, FastAPI, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import geo
from .db import get_sessionmaker
from .deps import SESSION_COOKIE, can_view, db_dep, optional_user, settings_dep
from .models import AnalyticsSalt, ApiStat, AuthSession, UsageDaily, UsageEvent, User
from .security import token_hash
from .settings import Settings

log = logging.getLogger("lactate.analytics")
router = APIRouter(prefix="/api", tags=["analytics"])

RETENTION = dt.timedelta(days=365)
MAX_EVENTS_PER_VISITOR_DAY = 3000  # a runaway script must not fill the table
PRESENCE_WINDOW = dt.timedelta(minutes=5)
FLUSH_SECONDS = 30  # API timings are summed in memory and written this often
UNSAFE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
# Calls that are not worth counting as actions (or are counted elsewhere).
SKIP_ACTIONS = re.compile(r"^/api/(t|auth/passkeys/(login|register)/options|health)$")
BOTS = re.compile(r"bot|crawl|spider|slurp|preview|monitor|uptime|curl|wget|python|httpx|go-http|java/|headless"
                  r"|lighthouse|facebookexternalhit|embedly|scan", re.I)
ID_SEGMENT = re.compile(r"/(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d+)(?=/|$)", re.I)
COACH_PATH = re.compile(r"^/athletes/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=/|$)", re.I)
EVENT_NAME = re.compile(r"^[a-z][a-z0-9_.-]{0,59}$")
CAMPAIGN_KEYS = ("utm_source", "utm_medium", "utm_campaign", "ref")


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


def campaign(search: str) -> dict:
    """utm_source / utm_medium / utm_campaign / ref from a link's query string; nothing else of it is kept."""
    try:
        query = parse_qs((search or "").lstrip("?"))
    except ValueError:
        return {}
    out = {}
    for key in CAMPAIGN_KEYS:
        value = (query.get(key) or [""])[0].strip().lower()
        if value:
            out[key.removeprefix("utm_")] = value[:60]
    return out


def clean_props(props: dict | None) -> dict:
    """At most 12 short scalar values: events carry flags and counts, not content."""
    out = {}
    for key, value in list((props or {}).items())[:12]:
        if not isinstance(key, str) or not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_]{0,29}", key):
            continue
        if isinstance(value, bool) or value is None:
            out[key] = value
        elif isinstance(value, (int, float)):
            out[key] = round(float(value), 3) if isinstance(value, float) else value
        elif isinstance(value, str):
            out[key] = value[:300]
    return out


_salt_lock = threading.Lock()
_salt_cache: dict[str, tuple[dt.date, str]] = {}
_counts: dict[tuple[dt.date, str], int] = {}


def daily_salt(db: Session, url: str) -> str:
    """Today's salt (UTC day). Creating it deletes older salts and folds events past RETENTION into daily totals."""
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
            roll_up(db, _now() - RETENTION)
            db.commit()
        _salt_cache[url] = (today, row.salt)
        for key in [k for k in _counts if k[0] != today]:
            del _counts[key]
        return row.salt


def roll_up(db: Session, before: dt.datetime) -> int:
    """Fold events before `before` into usage_daily (per UTC day, kind and name) and delete them."""
    totals: dict[tuple, list] = {}
    old = list(db.scalars(select(UsageEvent).where(UsageEvent.at < before)))
    for e in old:
        at = e.at if e.at.tzinfo else e.at.replace(tzinfo=dt.timezone.utc)
        key = (at.date(), e.kind, e.name)
        t = totals.setdefault(key, [0, set(), set()])
        t[0] += 1
        t[1].add(e.visitor)
        if e.user_id:
            t[2].add(e.user_id)
    for (day, kind, name), (count, visitors, accounts) in totals.items():
        row = db.get(UsageDaily, (day, kind, name))
        if row is None:
            db.add(UsageDaily(day=day, kind=kind, name=name, count=count, visitors=len(visitors), accounts=len(accounts)))
        else:
            row.count += count
            row.visitors += len(visitors)
            row.accounts += len(accounts)
    if old:
        db.execute(delete(UsageEvent).where(UsageEvent.at < before).execution_options(synchronize_session=False))
    return len(old)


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


# ---------- who is online (in memory, this process only) ----------

_presence: dict[str, dict] = {}
_presence_lock = threading.Lock()


def touch_presence(visitor: str, **info) -> None:
    with _presence_lock:
        entry = _presence.setdefault(visitor, {"since": _now()})
        entry.update(info, at=_now())
        cutoff = _now() - PRESENCE_WINDOW
        for key in [k for k, v in _presence.items() if v["at"] < cutoff]:
            del _presence[key]


def online() -> list[dict]:
    cutoff = _now() - PRESENCE_WINDOW
    with _presence_lock:
        return [dict(v) for v in _presence.values() if v["at"] >= cutoff]


# ---------- page views and events from the browser ----------

class ViewIn(BaseModel):
    path: str = Field(max_length=2000)
    search: str = Field(default="", max_length=2000)
    referrer: str = Field(default="", max_length=2000)
    lang: str = Field(default="", max_length=35)
    tz: str = Field(default="", max_length=60)
    width: int | None = Field(default=None, ge=0, le=20000)
    # Without `event` this is a page view; "ping" only says the page is still open (not stored).
    event: str | None = Field(default=None, max_length=60)
    props: dict | None = None


@router.post("/t", status_code=204)
def track(body: ViewIn, request: Request, db: Session = Depends(db_dep),
          settings: Settings = Depends(settings_dep), user: User | None = Depends(optional_user)):
    ua = request.headers.get("user-agent", "")
    if not ua or BOTS.search(ua):
        return Response(status_code=204)
    if body.event is not None and not EVENT_NAME.match(body.event):
        return Response(status_code=204)
    ip = _client_ip(request)
    visitor = visitor_hash(daily_salt(db, settings.database_url), ip, ua)
    path = normalize_path(body.path)
    if body.event == "ping":
        touch_presence(visitor, path=path, user_id=user.id if user else None)
        return Response(status_code=204)
    if _over_limit(visitor):
        return Response(status_code=204)
    device, browser, os_name = parse_agent(ua)
    place = geo.lookup(ip)
    props = clean_props(body.props) if body.event else {}
    coach = COACH_PATH.match(urlsplit(body.path or "/").path)
    if coach and user and coach.group(1) != user.id and can_view(db, user, coach.group(1)):
        props["athlete"] = coach.group(1)  # whose data a coach looks at
    if body.event is None:
        if body.width:
            props["w"] = body.width
        if utm := campaign(body.search):
            props["utm"] = utm
    kind = "view" if body.event is None else ("error" if body.event.startswith("error") else "event")
    scope = "coach" if path.startswith("/athletes/:id") else ("own" if user else "")
    db.add(UsageEvent(kind=kind, name=path if kind == "view" else body.event, user_id=user.id if user else None,
                      visitor=visitor, scope=scope, referrer=referrer_host(body.referrer, settings.rp_id) if kind == "view" else "",
                      device=device, browser=browser, os=os_name, lang=body.lang.split("-")[0].lower()[:10],
                      tz=body.tz[:50], country=place.get("country", ""), city=place.get("city", ""),
                      lat=place.get("lat"), lon=place.get("lon"),
                      props=({**props, "path": path} if kind != "view" else props) or None))
    touch_presence(visitor, path=path, user_id=user.id if user else None, device=device,
                   country=place.get("country", ""), city=place.get("city", ""))
    return Response(status_code=204)


# ---------- actions: every successful change through the API ----------
# The middleware runs before the request's own transaction is committed (a sign-in's session row isn't visible yet),
# so actions are written by a background thread a moment later. The same thread writes the API timings.

ACTION_DELAY = 1.0  # seconds
_queue: queue.Queue = queue.Queue()
_thread: threading.Thread | None = None
_thread_lock = threading.Lock()
_stats: dict[tuple, list] = defaultdict(lambda: [0, 0, 0, 0.0, 0.0, 0])  # count, 4xx, 5xx, total ms, max ms, slow
_stats_lock = threading.Lock()
_stats_url: str | None = None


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
        place = geo.lookup(item["ip"])
        db.add(UsageEvent(at=item["at"], kind=item.get("kind", "action"), name=item["name"], user_id=user_id,
                          visitor=visitor, scope=_scope(item["params"], user_id), device=device, browser=browser,
                          os=os_name, country=place.get("country", ""), city=place.get("city", ""),
                          lat=place.get("lat"), lon=place.get("lon"), props={"status": item["status"]}))
        db.commit()
        return True


def flush_stats(url: str | None = None) -> None:
    """Write the API timings summed in memory since the last flush."""
    url = url or _stats_url
    with _stats_lock:
        pending = dict(_stats)
        _stats.clear()
    if not pending or not url:
        return
    with get_sessionmaker(url)() as db:
        for (day, method, route), (count, c4, c5, total, peak, slow) in pending.items():
            row = db.get(ApiStat, (day, method, route))
            if row is None:
                db.add(ApiStat(day=day, method=method, route=route, count=count, client_errors=c4, server_errors=c5,
                               total_ms=total, max_ms=peak, slow=slow))
            else:
                row.count += count
                row.client_errors += c4
                row.server_errors += c5
                row.total_ms += total
                row.max_ms = max(row.max_ms, peak)
                row.slow += slow
        db.commit()


def _drain(wait: bool) -> None:
    last_flush = time.monotonic()
    while True:
        if wait and time.monotonic() - last_flush > FLUSH_SECONDS:
            last_flush = time.monotonic()
            try:
                flush_stats()
            except Exception:  # noqa: BLE001
                log.exception("could not write API timings")
        try:
            due, url, item = _queue.get(block=wait, timeout=FLUSH_SECONDS if wait else None)
        except queue.Empty:
            if not wait:
                return
            continue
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
    """Write queued actions and timings now (tests, shutdown)."""
    _queue.join()
    flush_stats()


def _session_token(request: Request, set_cookies: list[str]) -> str | None:
    for header in set_cookies:  # a sign-in sets the cookie only on the response
        if header.startswith(f"{SESSION_COOKIE}="):
            return header.split(";", 1)[0].split("=", 1)[1].strip('"') or None
    return request.cookies.get(SESSION_COOKIE)


def install(app: FastAPI, settings: Settings) -> None:
    global _stats_url
    _stats_url = settings.database_url
    app.include_router(router)

    @app.middleware("http")
    async def count_actions(request: Request, call_next):
        started = time.perf_counter()
        try:
            response = await call_next(request)
        except Exception:
            _time(request, 500, started)
            _queue_item(request, settings, 500, [])
            raise
        path = request.url.path
        if path.startswith("/api/") and path != "/api/t":
            _time(request, response.status_code, started)
        failed = response.status_code >= 500
        if path.startswith("/api/") and not SKIP_ACTIONS.match(path) and (failed or (
                (request.method in UNSAFE_METHODS or path == "/api/auth/export") and response.status_code < 400)):
            _queue_item(request, settings, response.status_code, response.headers.getlist("set-cookie"))
        return response


def _queue_item(request: Request, settings: Settings, status: int, set_cookies: list[str]) -> None:
    try:
        failed = status >= 500
        item = {"at": _now(), "name": f"{request.method} {_route(request)}"[:200], "status": status,
                "kind": "error" if failed else "action", "params": dict(request.scope.get("path_params") or {}),
                "token": _session_token(request, set_cookies), "ip": _client_ip(request),
                "ua": request.headers.get("user-agent", "")}
        if failed or not BOTS.search(item["ua"] or "bot"):
            _ensure_thread()
            _queue.put((time.monotonic() + ACTION_DELAY, settings.database_url, item))
    except Exception:  # noqa: BLE001
        log.exception("could not queue an action")


def _route(request: Request) -> str:
    route = getattr(request.scope.get("route"), "path", None)
    return route or "(no route)"  # unknown paths (scanners) are grouped, not listed one by one


def _time(request: Request, status: int, started: float) -> None:
    ms = (time.perf_counter() - started) * 1000
    key = (_now().date(), request.method, _route(request))
    with _stats_lock:
        s = _stats[key]
        s[0] += 1
        s[1] += 400 <= status < 500
        s[2] += status >= 500
        s[3] += ms
        s[4] = max(s[4], ms)
        s[5] += ms >= 1000
    _ensure_thread()


__all__ = ["campaign", "flush", "install", "normalize_path", "online", "parse_agent", "referrer_host", "roll_up"]
