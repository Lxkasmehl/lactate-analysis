"""Operator statistics: accounts, traffic, engagement, feature use, coach groups, errors, system health.
Only for admin accounts (and a weekly summary for the operator's own report, over /internal).

Training data appears here only as counts and dates (how many sessions, measurements, fits), never as values or
notes: the operator needs to know whether the app is used, not how anyone's lactate looks.
Days are counted in the operator's time zone (LACTATE_ADMIN_TZ, default Europe/Berlin)."""
from __future__ import annotations

import datetime as dt
import os
import statistics
from collections import Counter, defaultdict
from functools import lru_cache

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import analytics
from .analytics import parse_agent
from .deps import _aware, current_user, db_dep
from .models import (ApiStat, AuthSession, CoachLink, Cycle, Feedback, LactateMeasurement, ModelRun, Passkey, Rep,
                     ResearchSession, Shoe, TrainingDay, TrainingPhase, TrainingSession, UsageDaily, UsageEvent, User)
from .routes_internal import service_auth

router = APIRouter(prefix="/api/admin", tags=["admin"])
internal = APIRouter(prefix="/internal", tags=["internal"], include_in_schema=False)


def admin_user(user: User = Depends(current_user)) -> User:
    if not user.is_admin:
        raise HTTPException(status_code=404, detail="Not found.")
    return user


@lru_cache(maxsize=1)
def _tz():
    try:
        from zoneinfo import ZoneInfo
        return ZoneInfo(os.environ.get("LACTATE_ADMIN_TZ", "Europe/Berlin"))
    except Exception:  # noqa: BLE001 - no time zone data: count in UTC
        return dt.timezone.utc


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _local(value: dt.datetime) -> dt.datetime:
    return _aware(value).astimezone(_tz())


def _day(value: dt.datetime | None) -> str | None:
    return _local(value).date().isoformat() if value else None


def _iso(value: dt.datetime | None) -> str | None:
    return _aware(value).isoformat() if value else None


def _today() -> dt.date:
    return _now().astimezone(_tz()).date()


def _days(n: int) -> list[str]:
    today = _today()
    return [(today - dt.timedelta(days=i)).isoformat() for i in range(n - 1, -1, -1)]


def _since(days: int) -> dt.datetime:
    start = dt.datetime.combine(_today() - dt.timedelta(days=days - 1), dt.time(), tzinfo=_tz())
    return start.astimezone(dt.timezone.utc)


def _week(day: str | dt.date) -> str:
    d = dt.date.fromisoformat(day) if isinstance(day, str) else day
    return (d - dt.timedelta(days=d.weekday())).isoformat()


def _admins(db: Session) -> set[str]:
    return set(db.scalars(select(User.id).where(User.is_admin)))


def _events(db: Session, since: dt.datetime, until: dt.datetime | None = None, kind: str | None = None,
            exclude_admins: bool = True) -> list[UsageEvent]:
    query = select(UsageEvent).where(UsageEvent.at >= since)
    if until is not None:
        query = query.where(UsageEvent.at < until)
    if kind:
        query = query.where(UsageEvent.kind == kind)
    rows = list(db.scalars(query.order_by(UsageEvent.at)))
    if not exclude_admins:
        return rows
    admins = _admins(db)
    # A visitor code that belonged to an admin that day is the admin, also before signing in.
    admin_visitors = {(e.visitor, _day(e.at)) for e in rows if e.user_id in admins}
    return [e for e in rows if e.user_id not in admins and (e.visitor, _day(e.at)) not in admin_visitors]


def _top(counter: Counter, n: int = 12) -> list[dict]:
    return [{"name": k or "(none)", "count": v} for k, v in counter.most_common(n)]


def _real(u: User) -> bool:
    """A real account, not an athlete profile a coach keeps (those can't sign in)."""
    return getattr(u, "managed_by_id", None) is None


def _median(values: list[float]) -> float | None:
    return statistics.median(values) if values else None


# ---------- labels ----------

INSIGHT_TABS = {"factors": "Conditions", "curve": "Lactate curve", "shoes": "Shoes", "heart-rate": "Heart rate",
                "training": "Training", "quality": "Data quality", "cycles": "Training"}
PAGES = {
    "/": "Overview", "/sessions": "Session list", "/sessions/new": "Log session", "/sessions/:id": "Session detail",
    "/sessions/:id/edit": "Edit session", "/planner": "Planner", "/account": "Account", "/coaching": "Coach: athletes",
    "/coach-invite": "Coach invite", "/privacy": "Privacy policy", "/imprint": "Imprint", "/admin": "Admin",
}
SIGNED_OUT = {"/": "Sign-in page", "/register": "Sign-up page", "/verify": "Confirm e-mail", "/forgot": "Forgot password",
              "/reset": "Reset password", "/coach-invite": "Coach invite (signed out)"}
# Pages where people look at their results (the rest is entering data, settings, coaching).
ANALYSIS = {"Overview", "Session detail", "Planner"}
ACTIONS = {
    "POST /api/auth/login": "Sign in (password)", "POST /api/auth/passkeys/login": "Sign in (passkey)",
    "POST /api/auth/logout": "Sign out", "POST /api/auth/register": "Sign up", "POST /api/auth/verify": "Confirm e-mail",
    "POST /api/auth/resend-verification": "Resend confirmation", "POST /api/auth/forgot": "Forgot password",
    "POST /api/auth/reset": "Reset password", "PATCH /api/auth/me": "Change name or units",
    "POST /api/auth/password": "Change password", "POST /api/auth/passkeys/register": "Add passkey",
    "DELETE /api/auth/passkeys/{passkey_id}": "Remove passkey", "GET /api/auth/export": "Download data",
    "POST /api/auth/delete-account": "Delete account", "POST /api/auth/consent": "Consent to health data",
    "POST /api/athletes/{athlete_id}/watch-file": "Read watch file",
    "POST /api/athletes/{athlete_id}/sessions": "Log session",
    "PUT /api/athletes/{athlete_id}/sessions/{session_id}": "Edit session",
    "DELETE /api/athletes/{athlete_id}/sessions/{session_id}": "Delete session",
    "POST /api/athletes/{athlete_id}/cycles": "Add season", "PUT /api/athletes/{athlete_id}/cycles/{cycle_id}": "Edit season",
    "DELETE /api/athletes/{athlete_id}/cycles/{cycle_id}": "Delete season",
    "POST /api/athletes/{athlete_id}/phases": "Add break / easy stretch",
    "PUT /api/athletes/{athlete_id}/phases/{phase_id}": "Edit break / easy stretch",
    "DELETE /api/athletes/{athlete_id}/phases/{phase_id}": "Delete break / easy stretch",
    "POST /api/coaching/athletes": "Coach adds athlete without account",
    "PUT /api/coaching/athletes/{athlete_id}": "Coach edits athlete without account",
    "DELETE /api/coaching/athletes/{athlete_id}": "Coach removes athlete without account",
    "POST /api/coaching/invites": "Create coach invite", "POST /api/coaching/invites/accept": "Accept coach invite",
    "POST /api/coaching/requests": "Coach asks athlete", "POST /api/coaching/links/{link_id}/accept": "Accept coach request",
    "DELETE /api/coaching/links/{link_id}": "End coach connection", "POST /api/feedback": "Send feedback",
}
EVENTS = {"form.open": "Opened the session form", "form.step": "Next step in the session form",
          "form.saved": "Saved the session form", "form.abandoned": "Left the session form unsaved"}


def page_label(event: UsageEvent) -> tuple[str, str]:
    """(feature, area) of a page view."""
    path = event.name
    coach = path.startswith("/athletes/:id")
    if coach:
        path = path[len("/athletes/:id"):] or "/"
    if event.user_id is None and not coach:
        if path in SIGNED_OUT:
            return SIGNED_OUT[path], "Public"
        if path in {"/privacy", "/imprint"}:
            return PAGES[path], "Public"
    if path.startswith("/insights"):
        tab = path.split("/")[2] if path.count("/") >= 2 else "factors"
        label = f"Insights: {INSIGHT_TABS.get(tab, tab)}"
    elif path.startswith("/admin"):
        label = "Admin"
    elif path.startswith("/coaching"):
        label = "Coach: " + (path.split("/")[2] if path.count("/") >= 2 else "athletes")
    else:
        label = PAGES.get(path, path)
    area = "Coach view" if coach else ("Public" if label in {"Privacy policy", "Imprint"} else "App")
    return label, area


def is_analysis(label: str) -> bool:
    return label in ANALYSIS or label.startswith("Insights")


def action_label(name: str) -> str:
    return ACTIONS.get(name) or EVENTS.get(name) or name


# ---------- overview ----------

@router.get("/summary")
def summary(days: int = Query(30, ge=1, le=3650), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    now = _now()
    since, prev_since = _since(days), _since(days * 2)
    everyone = list(db.scalars(select(User)))
    users = [u for u in everyone if _real(u)]
    links = list(db.scalars(select(CoachLink)))
    active_links = [l for l in links if l.status == "active"]
    events = _events(db, prev_since)
    cur = [e for e in events if _aware(e.at) >= since]
    prev = [e for e in events if _aware(e.at) < since]

    def visits(rows):
        return len({(e.visitor, _day(e.at)) for e in rows if e.kind == "view"})

    last_seen = _last_seen(db)

    def active_within(d: int) -> int:
        cutoff = now - dt.timedelta(days=d)
        return sum(1 for u in users if last_seen.get(u.id) and last_seen[u.id] >= cutoff)

    session_rows = db.execute(select(TrainingSession.athlete_id, TrainingSession.created_at, TrainingSession.source)).all()
    runs = db.execute(select(ModelRun.athlete_id, ModelRun.status, ModelRun.created_at)).all()
    sessions_by_user = Counter(r.athlete_id for r in session_rows)
    fitted = {r.athlete_id for r in runs if r.status == "done"}

    new_users = [u for u in users if _aware(u.created_at) >= since]
    funnel = [
        {"step": "Visitors", "count": visits(cur)},
        {"step": "Saw the sign-up page", "count": len({(e.visitor, _day(e.at)) for e in cur
                                                      if e.kind == "view" and e.name == "/register"})},
        {"step": "Signed up", "count": len(new_users)},
        {"step": "Confirmed e-mail", "count": sum(1 for u in new_users if u.email_verified_at)},
        {"step": "Agreed to health data", "count": sum(1 for u in new_users if u.health_data_consent_at)},
        {"step": "Logged a session", "count": sum(1 for u in new_users if sessions_by_user[u.id] >= 1)},
        {"step": "Got an analysis", "count": sum(1 for u in new_users if u.id in fitted)},
        {"step": "3+ sessions", "count": sum(1 for u in new_users if sessions_by_user[u.id] >= 3)},
    ]

    daily = {d: {"date": d, "views": 0, "visitors": set(), "users": set(), "signups": 0, "sessions": 0, "actions": 0}
             for d in _days(days)}
    for e in cur:
        row = daily.get(_day(e.at))
        if row is None:
            continue
        if e.kind == "view":
            row["views"] += 1
            row["visitors"].add(e.visitor)
        elif e.kind == "action":
            row["actions"] += 1
        if e.user_id:
            row["users"].add(e.user_id)
    for u in users:
        if (row := daily.get(_day(u.created_at))):
            row["signups"] += 1
    for r in session_rows:
        if (row := daily.get(_day(r.created_at))):
            row["sessions"] += 1
    series = [{**r, "visitors": len(r["visitors"]), "users": len(r["users"])} for r in daily.values()]
    for old in _rolled_up(db, since):  # days older than the kept events
        row = next((s for s in series if s["date"] == old["date"]), None)
        if row is not None and not row["views"]:
            row["views"], row["visitors"] = old["views"], old["visitors"]

    weeks: Counter = Counter()
    for u in users:
        weeks[_week(_local(u.created_at).date())] += 1
    growth, total = [], 0
    for week in sorted(weeks):
        total += weeks[week]
        growth.append({"week": week, "new": weeks[week], "total": total})

    run_status = Counter(r.status for r in runs)
    recent = sorted(users, key=lambda u: _aware(u.created_at), reverse=True)[:8]
    return {
        "days": days,
        "accounts": {
            "total": len(users), "verified": sum(1 for u in users if u.email_verified_at),
            "consented": sum(1 for u in users if u.health_data_consent_at),
            "new": len(new_users), "newPrev": sum(1 for u in users if prev_since <= _aware(u.created_at) < since),
            "withSessions": sum(1 for u in users if sessions_by_user[u.id]),
            "coaches": len({l.coach_id for l in active_links}),
            "coached": len({l.athlete_id for l in active_links} - {u.id for u in everyone if not _real(u)}),
            "managed": len(everyone) - len(users),
            "passkeyUsers": db.scalar(select(func.count(func.distinct(Passkey.user_id)))) or 0,
        },
        "active": {"day": active_within(1), "week": active_within(7), "month": active_within(30)},
        "traffic": {"views": sum(1 for e in cur if e.kind == "view"), "viewsPrev": sum(1 for e in prev if e.kind == "view"),
                    "visits": visits(cur), "visitsPrev": visits(prev),
                    "actions": sum(1 for e in cur if e.kind == "action"),
                    "errors": sum(1 for e in cur if e.kind == "error")},
        "content": {
            "sessions": len(session_rows), "sessionsNew": sum(1 for r in session_rows if _aware(r.created_at) >= since),
            "measurements": db.scalar(select(func.count()).select_from(LactateMeasurement)) or 0,
            "reps": db.scalar(select(func.count()).select_from(Rep)) or 0,
            "fits": dict(run_status), "feedback": db.scalar(select(func.count()).select_from(Feedback)) or 0,
            "feedbackNew": db.scalar(select(func.count()).select_from(Feedback).where(Feedback.created_at >= since)) or 0,
            "linksActive": len(active_links), "linksPending": sum(1 for l in links if l.status == "pending"),
            "research": db.scalar(select(func.count(func.distinct(ResearchSession.donor_id)))) or 0,
        },
        "online": len(analytics.online()),
        "funnel": funnel, "series": series, "growth": growth,
        "recent": [{"id": u.id, "name": u.display_name, "email": u.email, "created": _iso(u.created_at),
                    "verified": u.email_verified_at is not None, "sessions": sessions_by_user[u.id]} for u in recent],
    }


def _rolled_up(db: Session, since: dt.datetime) -> list[dict]:
    """Daily views and visitors from usage_daily (events older than the retention), as far back as `since`."""
    rows = db.execute(select(UsageDaily.day, func.sum(UsageDaily.count), func.sum(UsageDaily.visitors))
                      .where(UsageDaily.kind == "view", UsageDaily.day >= since.date()).group_by(UsageDaily.day)).all()
    return [{"date": d.isoformat(), "views": int(c or 0), "visitors": int(v or 0)} for d, c, v in rows]


def _last_seen(db: Session) -> dict[str, dt.datetime]:
    seen: dict[str, dt.datetime] = {}
    for user_id, at in db.execute(select(AuthSession.user_id, func.max(AuthSession.last_seen_at)).group_by(AuthSession.user_id)):
        seen[user_id] = _aware(at)
    for user_id, at in db.execute(select(UsageEvent.user_id, func.max(UsageEvent.at)).where(UsageEvent.user_id.isnot(None))
                                  .group_by(UsageEvent.user_id)):
        if user_id not in seen or _aware(at) > seen[user_id]:
            seen[user_id] = _aware(at)
    return seen


# ---------- traffic ----------

def _visit_source(rows: list[UsageEvent]) -> str:
    """Where a visit came from: campaign link first, then the referring site."""
    for r in rows:
        utm = (r.props or {}).get("utm") or {}
        if utm.get("source") or utm.get("ref"):
            return f"{utm.get('source') or utm.get('ref')} (link)"
    return next((r.referrer for r in rows if r.referrer), "") or "Direct / unknown"


@router.get("/traffic")
def traffic(days: int = Query(30, ge=1, le=3650), include_admins: bool = False, _: User = Depends(admin_user),
            db: Session = Depends(db_dep)):
    views = _events(db, _since(days), kind="view", exclude_admins=not include_admins)
    daily = {d: {"date": d, "signedIn": 0, "signedOut": 0, "visitors": set()} for d in _days(days)}
    pages: dict[str, dict] = {}
    visits: dict[tuple, list[UsageEvent]] = defaultdict(list)
    heat = [[0] * 24 for _ in range(7)]
    for e in views:
        local = _local(e.at)
        row = daily.get(local.date().isoformat())
        if row is not None:
            row["signedIn" if e.user_id else "signedOut"] += 1
            row["visitors"].add(e.visitor)
        label, area = page_label(e)
        page = pages.setdefault(label, {"name": label, "area": area, "path": e.name, "views": 0, "visitors": set(),
                                        "users": set()})
        page["views"] += 1
        page["visitors"].add((e.visitor, local.date()))
        if e.user_id:
            page["users"].add(e.user_id)
        visits[(e.visitor, local.date())].append(e)
        heat[local.weekday()][local.hour] += 1

    entries, referrers, devices, browsers, oses, langs, tzs, widths, countries, cities, campaigns = (Counter() for _ in range(11))
    lengths = []
    for rows in visits.values():
        first = rows[0]
        entries[page_label(first)[0]] += 1
        referrers[_visit_source(rows)] += 1
        devices[first.device] += 1
        browsers[first.browser] += 1
        oses[first.os] += 1
        langs[first.lang or "?"] += 1
        tzs[first.tz or "?"] += 1
        countries[first.country or "?"] += 1
        if first.city:
            cities[f"{first.city}, {first.country}"] += 1
        for r in rows:
            if utm := (r.props or {}).get("utm"):
                campaigns[" / ".join(v for v in (utm.get("source") or utm.get("ref"), utm.get("medium"), utm.get("campaign")) if v)] += 1
                break
        w = (first.props or {}).get("w")
        widths["< 640 px" if w and w < 640 else "640–1023 px" if w and w < 1024 else "1024–1439 px" if w and w < 1440
               else "≥ 1440 px" if w else "?"] += 1
        lengths.append(len(rows))
    daily_out = [{**r, "visitors": len(r["visitors"])} for r in daily.values()]
    for old in _rolled_up(db, _since(days)):
        row = next((d for d in daily_out if d["date"] == old["date"]), None)
        if row is not None and not (row["signedIn"] or row["signedOut"]):
            row["signedOut"], row["visitors"] = old["views"], old["visitors"]  # split unknown for old days
    return {
        "days": days, "daily": daily_out,
        "pages": sorted(({**p, "visitors": len(p["visitors"]), "users": len(p["users"])} for p in pages.values()),
                        key=lambda p: -p["views"]),
        "visits": {"count": len(visits), "pagesPerVisit": round(statistics.mean(lengths), 1) if lengths else 0,
                   "bounce": round(sum(1 for n in lengths if n == 1) / len(lengths), 3) if lengths else 0},
        "entries": _top(entries), "referrers": _top(referrers), "devices": _top(devices), "browsers": _top(browsers),
        "os": _top(oses), "languages": _top(langs), "timezones": _top(tzs), "widths": _top(widths), "heat": heat,
        "countries": _top(countries, 30), "cities": _top(cities, 30), "campaigns": _top(campaigns, 30),
    }


@router.get("/geo")
def geo_map(days: int = Query(30, ge=1, le=3650), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    """Visits and accounts per city (the city's coordinates, from the IP lookup)."""
    places: dict[tuple, dict] = {}
    seen = set()
    for e in _events(db, _since(days)):
        if e.lat is None or e.lon is None or e.kind != "view":
            continue
        key = (e.city, e.country)
        p = places.setdefault(key, {"city": e.city, "country": e.country, "lat": e.lat, "lon": e.lon, "visits": 0,
                                    "accounts": set()})
        if (e.visitor, _day(e.at)) not in seen:
            seen.add((e.visitor, _day(e.at)))
            p["visits"] += 1
        if e.user_id:
            p["accounts"].add(e.user_id)
    return {"places": sorted(({**p, "accounts": len(p["accounts"])} for p in places.values()), key=lambda p: -p["visits"])}


# ---------- engagement: do people come back, log, look at their results ----------

def _activity(db: Session, since: dt.datetime) -> dict[str, dict]:
    """Per account since a date: days active, own logging (sessions created, not imports), own analysis views and
    which analysis tools, coach activity (views of athletes' data, sessions logged for athletes without account)."""
    users = {u.id: u for u in db.scalars(select(User))}
    act: dict[str, dict] = defaultdict(lambda: {"days": set(), "logged": 0, "analysis": 0, "tools": Counter(),
                                                "coach": 0, "views": 0, "weeksLogged": set(), "weeksAnalyzed": set(),
                                                "weeksActive": set()})
    for e in db.scalars(select(UsageEvent).where(UsageEvent.at >= since, UsageEvent.user_id.isnot(None))):
        a = act[e.user_id]
        day = _day(e.at)
        a["days"].add(day)
        a["weeksActive"].add(_week(day))
        if e.kind != "view":
            if e.scope == "coach":
                a["coach"] += 1
            continue
        a["views"] += 1
        label, area = page_label(e)
        if area == "Coach view" or label.startswith("Coach"):
            a["coach"] += 1
        elif is_analysis(label):
            a["analysis"] += 1
            a["tools"][label] += 1
            a["weeksAnalyzed"].add(_week(day))
    for athlete_id, created, source in db.execute(select(TrainingSession.athlete_id, TrainingSession.created_at,
                                                         TrainingSession.source).where(TrainingSession.created_at >= since)):
        if source == "import":
            continue
        owner = users.get(athlete_id)
        if owner is None:
            continue
        day = _day(created)
        if _real(owner):
            a = act[athlete_id]
            a["logged"] += 1
            a["weeksLogged"].add(_week(day))
        else:  # an athlete without account: the coach logged it
            a = act[owner.managed_by_id]
            a["coach"] += 1
        a["days"].add(day)
        a["weeksActive"].add(_week(day))
    return act


SEGMENTS = [
    ("both", "Logs and looks at results"), ("logs", "Logs, rarely looks"), ("looks", "Looks, doesn't log"),
    ("coach", "Coaching only"), ("browse", "Only looked around"), ("idle", "Not active"),
]


def segment(a: dict | None) -> str:
    if not a or not a["days"]:
        return "idle"
    logs, looks = a["logged"] > 0, a["analysis"] >= 2
    if logs and looks:
        return "both"
    if logs:
        return "logs"
    if a["analysis"] > 0:
        return "looks"
    if a["coach"] > 0:
        return "coach"
    return "browse"


@router.get("/engagement")
def engagement(days: int = Query(30, ge=7, le=3650), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    since = _since(days)
    admins = _admins(db)
    users = [u for u in db.scalars(select(User)) if _real(u) and u.id not in admins]
    act = _activity(db, since)

    # Segments: what people did in this period.
    seg_users: dict[str, list] = defaultdict(list)
    tools_by_seg: dict[str, Counter] = defaultdict(Counter)
    for u in users:
        s = segment(act.get(u.id))
        a = act.get(u.id)
        seg_users[s].append({"id": u.id, "name": u.display_name or u.email})
        for tool in (a["tools"] if a else {}):
            tools_by_seg[s][tool] += 1
    tools = sorted({t for c in tools_by_seg.values() for t in c}, key=lambda t: -sum(c[t] for c in tools_by_seg.values()))

    # Regularity: weeks with at least one logged session among the last 8 weeks (everyone who logged at all).
    eight = _since(56)
    act8 = _activity(db, eight)
    ever_logged = {a for a, src in db.execute(select(TrainingSession.athlete_id, TrainingSession.source)) if src != "import"}
    regular = Counter()
    gaps = []
    for u in users:
        if u.id not in ever_logged:
            continue
        regular[len(act8[u.id]["weeksLogged"]) if u.id in act8 else 0] += 1
        created = sorted(_aware(c) for (c,) in db.execute(select(TrainingSession.created_at).where(
            TrainingSession.athlete_id == u.id, TrainingSession.source != "import")))
        gaps += [(b - a).total_seconds() / 86400 for a, b in zip(created, created[1:])]
    gap_buckets = Counter("< 3 days" if g < 3 else "3–6 days" if g < 7 else "1–2 weeks" if g < 14 else "2–4 weeks" if g < 28
                          else "4+ weeks" for g in gaps)

    # How often people come back: days active in the period.
    freq = Counter()
    for u in users:
        n = len(act[u.id]["days"]) if u.id in act else 0
        freq["0" if n == 0 else "1" if n == 1 else "2–3" if n <= 3 else "4–7" if n <= 7 else "8–14" if n <= 14 else "15+"] += 1
    month = _since(30)
    per_day = Counter()
    month_users = set()
    for uid, a in act.items():
        if uid in admins:
            continue
        for d in a["days"]:
            if d >= month.date().isoformat():
                per_day[d] += 1
                month_users.add(uid)
    stickiness = (sum(per_day.values()) / 30 / len(month_users)) if month_users else None

    return {
        "days": days,
        "segments": [{"key": k, "label": label, "count": len(seg_users[k]), "users": seg_users[k][:50]} for k, label in SEGMENTS],
        "tools": {"names": tools, "bySegment": {k: [tools_by_seg[k][t] for t in tools] for k, _ in SEGMENTS}},
        "cohorts": _cohorts(db, users, admins),
        "regularity": [{"weeks": w, "count": regular.get(w, 0)} for w in range(9)],
        "gaps": [{"name": k, "count": gap_buckets.get(k, 0)} for k in ("< 3 days", "3–6 days", "1–2 weeks", "2–4 weeks", "4+ weeks")],
        "frequency": [{"name": k, "count": freq.get(k, 0)} for k in ("0", "1", "2–3", "4–7", "8–14", "15+")],
        "stickiness": stickiness,
        "timeToValue": _time_to_value(db, users),
        "signupSources": _signup_sources(db, since),
        "form": _form_funnel(db, since),
    }


COHORT_WEEKS = 12


def _cohorts(db: Session, users: list[User], admins: set[str]) -> dict:
    """Per sign-up week: share of the accounts that were active / logged / looked at results N weeks later."""
    start = _since(7 * (COHORT_WEEKS + 1))
    act = _activity(db, start)
    this_week = _week(_today())
    cohorts: dict[str, list[User]] = defaultdict(list)
    for u in users:
        week = _week(_local(u.created_at).date())
        if week >= _week(start.astimezone(_tz()).date()):
            cohorts[week].append(u)
    out = {"active": [], "logged": [], "analyzed": []}
    for week in sorted(cohorts):
        members = cohorts[week]
        span = (dt.date.fromisoformat(this_week) - dt.date.fromisoformat(week)).days // 7
        for metric, key in (("active", "weeksActive"), ("logged", "weeksLogged"), ("analyzed", "weeksAnalyzed")):
            values = []
            for offset in range(min(span, COHORT_WEEKS) + 1):
                target = (dt.date.fromisoformat(week) + dt.timedelta(weeks=offset)).isoformat()
                hit = sum(1 for u in members if u.id in act and target in act[u.id][key])
                values.append(round(hit / len(members), 3))
            out[metric].append({"week": week, "size": len(members), "values": values})
    return out


def _time_to_value(db: Session, users: list[User]) -> dict:
    first_session = {a: _aware(c) for a, c in db.execute(
        select(TrainingSession.athlete_id, func.min(TrainingSession.created_at))
        .where(TrainingSession.source != "import").group_by(TrainingSession.athlete_id))}
    first_fit = {a: _aware(c) for a, c in db.execute(
        select(ModelRun.athlete_id, func.min(ModelRun.finished_at)).where(ModelRun.status == "done")
        .group_by(ModelRun.athlete_id))}
    order = ["< 1 hour", "< 1 day", "< 1 week", "< 1 month", "later", "not yet"]

    def bucket(start: dt.datetime, end: dt.datetime | None) -> tuple[str, float | None]:
        if end is None:
            return "not yet", None
        hours = max(0.0, (end - start).total_seconds() / 3600)
        return ("< 1 hour" if hours < 1 else "< 1 day" if hours < 24 else "< 1 week" if hours < 168
                else "< 1 month" if hours < 720 else "later"), hours

    steps = {"verified": ("Confirm e-mail", lambda u: _aware(u.email_verified_at) if u.email_verified_at else None),
             "session": ("First session", lambda u: first_session.get(u.id)),
             "fit": ("First analysis", lambda u: first_fit.get(u.id))}
    out = []
    for key, (label, when) in steps.items():
        counts, hours = Counter(), []
        for u in users:
            b, h = bucket(_aware(u.created_at), when(u))
            counts[b] += 1
            if h is not None:
                hours.append(h)
        out.append({"key": key, "label": label, "medianHours": _median(hours),
                    "buckets": [{"name": k, "count": counts.get(k, 0)} for k in order]})
    return {"steps": out, "unconfirmed": sum(1 for u in users if not u.email_verified_at)}


def _signup_sources(db: Session, since: dt.datetime) -> list[dict]:
    """Where people who signed up came from: the first page view of the same visitor that day."""
    events = _events(db, since - dt.timedelta(days=1))
    by_visit: dict[tuple, list[UsageEvent]] = defaultdict(list)
    for e in events:
        by_visit[(e.visitor, _day(e.at))].append(e)
    sources = Counter()
    for e in events:
        if e.kind == "action" and e.name == "POST /api/auth/register" and _aware(e.at) >= since:
            views = [v for v in by_visit[(e.visitor, _day(e.at))] if v.kind == "view"]
            sources[_visit_source(views) if views else "Direct / unknown"] += 1
    return _top(sources, 20)


def _form_funnel(db: Session, since: dt.datetime) -> dict:
    """The session form: opened, steps reached, saved or left, how long, with which helpers."""
    events = [e for e in _events(db, since) if e.kind == "event" and e.name.startswith("form.")]
    opened = [e for e in events if e.name == "form.open" and (e.props or {}).get("mode") == "new"]
    reached = Counter()
    for e in events:
        if e.name == "form.step" and (e.props or {}).get("mode") == "new":
            reached[int((e.props or {}).get("step") or 0)] += 1
    saved = [e for e in events if e.name == "form.saved" and (e.props or {}).get("mode") == "new"]
    left = [e for e in events if e.name == "form.abandoned" and (e.props or {}).get("mode") == "new"]
    left_at = Counter(int((e.props or {}).get("step") or 0) + 1 for e in left)
    helpers = Counter()
    for e in saved:
        for key in ("watch", "quick", "text"):
            helpers[key] += bool((e.props or {}).get(key))
    by_device = Counter(e.device for e in saved)
    return {
        "opened": len(opened), "step2": reached.get(1, 0), "step3": reached.get(2, 0), "saved": len(saved),
        "abandoned": len(left), "abandonedAt": [{"step": s, "count": left_at.get(s, 0)} for s in (1, 2, 3)],
        "medianSeconds": _median([float((e.props or {}).get("seconds") or 0) for e in saved if (e.props or {}).get("seconds")]),
        "helpers": {"watch": helpers["watch"], "quick": helpers["quick"], "text": helpers["text"]},
        "devices": _top(by_device), "edits": sum(1 for e in events if e.name == "form.saved" and (e.props or {}).get("mode") == "edit"),
    }


# ---------- features ----------

@router.get("/features")
def features(days: int = Query(30, ge=1, le=3650), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    events = _events(db, _since(days))
    weeks = sorted({_week(d) for d in _days(days)})
    feats: dict[str, dict] = {}
    acts: dict[str, dict] = {}
    for e in events:
        if e.kind == "view":
            if e.user_id is None:
                continue
            label, area = page_label(e)
            f = feats.setdefault(label, {"name": label, "area": area, "views": 0, "users": set(), "last": None,
                                         "weekly": Counter()})
            f["views"] += 1
        elif e.kind in ("action", "event"):
            label = action_label(e.name)
            f = acts.setdefault(label, {"name": label, "route": e.name, "count": 0, "users": set(), "last": None,
                                        "coach": 0, "weekly": Counter()})
            f["count"] += 1
            f["coach"] += e.scope == "coach"
        else:
            continue
        if e.user_id:
            f["users"].add(e.user_id)
        f["last"] = _iso(e.at)
        f["weekly"][_week(_day(e.at))] += 1

    def out(f):
        return {**f, "users": len(f["users"]), "weekly": [f["weekly"].get(w, 0) for w in weeks]}

    sources: dict[str, Counter] = defaultdict(Counter)
    for created, source in db.execute(select(TrainingSession.created_at, TrainingSession.source)
                                      .where(TrainingSession.created_at >= _since(days))):
        sources[source or "web"][_week(_day(created))] += 1
    return {
        "days": days, "weeks": weeks,
        "features": sorted((out(f) for f in feats.values()), key=lambda f: -f["views"]),
        "actions": sorted((out(a) for a in acts.values()), key=lambda a: -a["count"]),
        "sessionSources": [{"name": s, "weekly": [c.get(w, 0) for w in weeks], "total": sum(c.values())}
                           for s, c in sorted(sources.items())],
    }


# ---------- users ----------

def _per_user(db: Session) -> dict[str, dict]:
    stats: dict[str, dict] = defaultdict(lambda: {"sessions": 0, "measurements": 0, "lastSession": None,
                                                  "sources": Counter(), "fits": 0, "fitsFailed": 0, "lastFit": None,
                                                  "passkeys": 0, "feedback": 0, "devices": 0, "coaches": 0,
                                                  "athletes": 0, "managedAthletes": 0, "pendingLinks": 0, "phases": 0,
                                                  "shoes": 0, "cycles": 0, "watchDays": 0})
    for athlete, date, source in db.execute(select(TrainingSession.athlete_id, TrainingSession.date, TrainingSession.source)):
        s = stats[athlete]
        s["sessions"] += 1
        s["sources"][source or "web"] += 1
        s["lastSession"] = max(s["lastSession"] or "", date.isoformat())
    for athlete, n in db.execute(select(TrainingSession.athlete_id, func.count(LactateMeasurement.id))
                                 .join(LactateMeasurement, LactateMeasurement.session_id == TrainingSession.id)
                                 .group_by(TrainingSession.athlete_id)):
        stats[athlete]["measurements"] = n
    for athlete, status, finished in db.execute(select(ModelRun.athlete_id, ModelRun.status, ModelRun.finished_at)):
        s = stats[athlete]
        s["fits"] += status == "done"
        s["fitsFailed"] += status == "failed"
        if finished and (s["lastFit"] is None or _iso(finished) > s["lastFit"]):
            s["lastFit"] = _iso(finished)
    for model, key in ((Passkey, "passkeys"), (Feedback, "feedback"), (AuthSession, "devices")):
        for user_id, n in db.execute(select(model.user_id, func.count()).group_by(model.user_id)):
            stats[user_id][key] = n
    for model, key in ((TrainingPhase, "phases"), (Shoe, "shoes"), (Cycle, "cycles"), (TrainingDay, "watchDays")):
        for athlete, n in db.execute(select(model.athlete_id, func.count()).group_by(model.athlete_id)):
            stats[athlete][key] = n
    managed = {u.id for u in db.scalars(select(User)) if not _real(u)}
    for link in db.scalars(select(CoachLink)):
        if link.status == "active":
            stats[link.coach_id]["managedAthletes" if link.athlete_id in managed else "athletes"] += 1
            stats[link.athlete_id]["coaches"] += 1
        else:
            stats[link.coach_id]["pendingLinks"] += 1
    return stats


@router.get("/users")
def users(_: User = Depends(admin_user), db: Session = Depends(db_dep)):
    stats = _per_user(db)
    seen = _last_seen(db)
    month = _since(30)
    act = _activity(db, month)
    places: dict[str, Counter] = defaultdict(Counter)
    for uid, country, city in db.execute(select(UsageEvent.user_id, UsageEvent.country, UsageEvent.city)
                                         .where(UsageEvent.at >= month, UsageEvent.user_id.isnot(None), UsageEvent.country != "")):
        places[uid][f"{city}, {country}" if city else country] += 1
    everyone = list(db.scalars(select(User)))
    names = {u.id: u.display_name or u.email for u in everyone}
    rows = []
    for u in everyone:
        s, a = stats[u.id], act.get(u.id)
        rows.append({
            "id": u.id, "name": u.display_name, "email": u.email if _real(u) else "", "isAdmin": u.is_admin,
            "units": u.units, "created": _iso(u.created_at), "verified": u.email_verified_at is not None,
            "consent": u.health_data_consent_at is not None, "lastSeen": _iso(seen.get(u.id)),
            "managedBy": names.get(u.managed_by_id) if not _real(u) else None,
            "managedById": u.managed_by_id if not _real(u) else None,
            **{k: v for k, v in s.items() if k != "sources"}, "sources": dict(s["sources"]),
            "views30": a["views"] if a else 0, "activeDays30": len(a["days"]) if a else 0,
            "logged30": a["logged"] if a else 0, "analysis30": a["analysis"] if a else 0,
            "segment": segment(a) if _real(u) else "managed",
            "topFeatures": [k for k, _ in a["tools"].most_common(3)] if a else [],
            "place": places[u.id].most_common(1)[0][0] if places[u.id] else None,
        })
    rows.sort(key=lambda r: r["lastSeen"] or "", reverse=True)
    return {"users": rows, "segments": dict(SEGMENTS)}


@router.get("/users/{user_id}")
def user_detail(user_id: str, _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    u = db.get(User, user_id)
    if u is None:
        raise HTTPException(status_code=404, detail="Not found.")
    stats = _per_user(db)[u.id]
    events = list(db.scalars(select(UsageEvent).where(UsageEvent.user_id == u.id).order_by(UsageEvent.at)))
    days = _days(90)
    daily = {d: {"date": d, "views": 0, "actions": 0, "analysis": 0, "logged": 0} for d in days}
    feats, acts, places = Counter(), Counter(), Counter()
    for e in events:
        row = daily.get(_day(e.at))
        if e.kind == "view":
            label = page_label(e)[0]
            feats[label] += 1
            if row:
                row["views"] += 1
                row["analysis"] += is_analysis(label) and e.scope != "coach"
        elif e.kind in ("action", "event"):
            acts[action_label(e.name)] += 1
            if row and e.kind == "action":
                row["actions"] += 1
        if e.country:
            places[f"{e.city}, {e.country}" if e.city else e.country] += 1
    for created, source in db.execute(select(TrainingSession.created_at, TrainingSession.source)
                                      .where(TrainingSession.athlete_id == u.id)):
        if source != "import" and (row := daily.get(_day(created))):
            row["logged"] += 1
    months = Counter(d.strftime("%Y-%m") for d in db.scalars(select(TrainingSession.date)
                                                              .where(TrainingSession.athlete_id == u.id)))
    everyone = {x.id: x for x in db.scalars(select(User))}
    links = []
    for l in db.scalars(select(CoachLink).where((CoachLink.coach_id == u.id) | (CoachLink.athlete_id == u.id))):
        other = everyone.get(l.coach_id if l.athlete_id == u.id else l.athlete_id)
        athlete = everyone.get(l.athlete_id)
        links.append({"role": "coach" if l.athlete_id == u.id else "athlete", "id": other.id if other else "",
                      "name": other.display_name if other else "?",
                      "status": "managed" if athlete is not None and not _real(athlete) else l.status,
                      "since": _iso(l.accepted_at or l.created_at)})
    # Which athletes a coach looks at, and how often.
    watched = Counter((e.props or {}).get("athlete") for e in events if e.scope == "coach" and (e.props or {}).get("athlete"))
    coach_views = [{"id": aid, "name": everyone[aid].display_name if aid in everyone else "?", "views": n}
                   for aid, n in watched.most_common(20)]
    devices = []
    for a in db.scalars(select(AuthSession).where(AuthSession.user_id == u.id).order_by(AuthSession.last_seen_at.desc())):
        device, browser, os_name = parse_agent(a.user_agent)
        devices.append({"device": device, "browser": browser, "os": os_name, "signedIn": _iso(a.created_at),
                        "lastSeen": _iso(a.last_seen_at), "expired": _aware(a.expires_at) < _now()})
    runs = [{"status": r.status, "created": _iso(r.created_at),
             "seconds": (_aware(r.finished_at) - _aware(r.started_at)).total_seconds() if r.finished_at and r.started_at else None,
             "error": (r.error or "").strip().splitlines()[-1][:200] if r.error else ""}
            for r in db.scalars(select(ModelRun).where(ModelRun.athlete_id == u.id).order_by(ModelRun.created_at.desc()).limit(20))]
    feedback = [{"category": f.category, "message": f.message, "page": f.page, "created": _iso(f.created_at)}
                for f in db.scalars(select(Feedback).where(Feedback.user_id == u.id).order_by(Feedback.created_at.desc()))]
    recent = [{"at": _iso(e.at), "kind": e.kind,
               "name": page_label(e)[0] if e.kind == "view" else action_label(e.name)
               + (f": {(e.props or {}).get('message', '')[:80]}" if e.kind == "error" else ""),
               "scope": e.scope, "device": e.device, "place": e.city or e.country}
              for e in reversed(events[-80:])]
    act = _activity(db, _since(30)).get(u.id)
    return {
        "user": {"id": u.id, "name": u.display_name, "email": u.email if _real(u) else "", "isAdmin": u.is_admin,
                 "units": u.units, "created": _iso(u.created_at), "verified": _iso(u.email_verified_at),
                 "consent": _iso(u.health_data_consent_at), "lastSeen": _iso(_last_seen(db).get(u.id)),
                 "managedBy": everyone[u.managed_by_id].display_name if not _real(u) and u.managed_by_id in everyone else None,
                 "segment": segment(act) if _real(u) else "managed"},
        "stats": {**{k: v for k, v in stats.items() if k != "sources"}, "sources": dict(stats["sources"])},
        "daily": list(daily.values()), "features": _top(feats, 20), "actions": _top(acts, 20), "places": _top(places, 8),
        "sessionMonths": [{"month": m, "count": months[m]} for m in sorted(months)],
        "links": links, "coachViews": coach_views, "devices": devices, "runs": runs, "feedback": feedback, "recent": recent,
    }


# ---------- coach groups ----------

@router.get("/network")
def network(_: User = Depends(admin_user), db: Session = Depends(db_dep)):
    stats = _per_user(db)
    seen = _last_seen(db)
    links = list(db.scalars(select(CoachLink)))
    everyone = list(db.scalars(select(User)))
    managed = [u for u in everyone if not _real(u)]
    managed_ids = {u.id for u in managed}
    connected = {l.coach_id for l in links} | {l.athlete_id for l in links}
    # How often each coach looked at each athlete's data in the last 30 days.
    looks: Counter = Counter()
    last_look: dict[tuple, dt.datetime] = {}
    coach_views: Counter = Counter()
    for e in db.scalars(select(UsageEvent).where(UsageEvent.at >= _since(30), UsageEvent.scope == "coach",
                                                 UsageEvent.user_id.isnot(None))):
        coach_views[e.user_id] += 1
        if aid := (e.props or {}).get("athlete"):
            looks[(e.user_id, aid)] += 1
            last_look[(e.user_id, aid)] = max(last_look.get((e.user_id, aid), _aware(e.at)), _aware(e.at))
    nodes = [{"id": u.id, "name": u.display_name or u.email.split("@")[0], "email": u.email if _real(u) else "",
              "sessions": stats[u.id]["sessions"], "lastSeen": _iso(seen.get(u.id)),
              "coach": stats[u.id]["athletes"] + stats[u.id]["managedAthletes"] > 0, "managed": not _real(u),
              "connected": u.id in connected, "coachViews30": coach_views.get(u.id, 0)}
             for u in everyone]

    def edge(coach, athlete, status, since):
        return {"coach": coach, "athlete": athlete, "status": status, "since": since,
                "views30": looks.get((coach, athlete), 0), "lastView": _iso(last_look.get((coach, athlete)))}

    edges = [edge(l.coach_id, l.athlete_id, "managed" if l.athlete_id in managed_ids else l.status,
                  _iso(l.accepted_at or l.created_at)) for l in links]
    return {"nodes": nodes, "edges": edges}


# ---------- live ----------

@router.get("/live")
def live(_: User = Depends(admin_user), db: Session = Depends(db_dep)):
    admins = _admins(db)
    names = {u.id: u.display_name or u.email for u in db.scalars(select(User))}
    people = []
    for p in analytics.online():
        if p.get("user_id") in admins:
            continue
        label = page_label(UsageEvent(name=p.get("path") or "/", user_id=p.get("user_id"), kind="view"))[0]
        people.append({"name": names.get(p.get("user_id")) if p.get("user_id") else None, "id": p.get("user_id"),
                       "page": label, "device": p.get("device", ""), "place": p.get("city") or p.get("country") or "",
                       "since": _iso(p.get("since")), "at": _iso(p.get("at"))})
    stream = []
    for e in _events(db, _now() - dt.timedelta(hours=2))[-40:][::-1]:
        name = page_label(e)[0] if e.kind == "view" else action_label(e.name)
        stream.append({"at": _iso(e.at), "kind": e.kind, "name": name, "who": names.get(e.user_id) if e.user_id else None,
                       "id": e.user_id, "device": e.device, "place": e.city or e.country})
    return {"online": sorted(people, key=lambda p: p["at"] or "", reverse=True), "stream": stream}


# ---------- errors and speed ----------

@router.get("/errors")
def errors(days: int = Query(30, ge=1, le=3650), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    since = _since(days)
    analytics.flush_stats()
    browser: dict[str, dict] = {}
    server: dict[str, dict] = {}
    daily = {d: {"date": d, "browser": 0, "server": 0} for d in _days(days)}
    for e in _events(db, since, kind="error", exclude_admins=False):
        p = e.props or {}
        is_server = e.name.split(" ")[0] in {"GET", "POST", "PUT", "PATCH", "DELETE"}
        key = e.name if is_server else (p.get("message") or e.name)[:200]
        group = (server if is_server else browser).setdefault(key, {"name": key, "count": 0, "accounts": set(),
                                                                    "pages": Counter(), "browsers": Counter(), "last": None})
        group["count"] += 1
        if e.user_id:
            group["accounts"].add(e.user_id)
        group["pages"][page_label(UsageEvent(name=p.get("path") or "/", user_id=e.user_id, kind="view"))[0]
                       if not is_server else e.name] += 1
        group["browsers"][f"{e.browser} · {e.os}"] += 1
        group["last"] = _iso(e.at)
        if (row := daily.get(_day(e.at))):
            row["server" if is_server else "browser"] += 1

    def out(groups):
        return sorted(({**g, "accounts": len(g["accounts"]), "pages": _top(g["pages"], 3), "browsers": _top(g["browsers"], 3)}
                       for g in groups.values()), key=lambda g: -g["count"])

    routes: dict[tuple, dict] = {}
    req_daily = {d: {"date": d, "requests": 0, "failed": 0, "totalMs": 0.0} for d in _days(days)}
    for s in db.scalars(select(ApiStat).where(ApiStat.day >= since.date())):
        r = routes.setdefault((s.method, s.route), {"name": f"{s.method} {s.route}", "label": action_label(f"{s.method} {s.route}"),
                                                     "count": 0, "clientErrors": 0, "serverErrors": 0, "totalMs": 0.0,
                                                     "maxMs": 0.0, "slow": 0})
        r["count"] += s.count
        r["clientErrors"] += s.client_errors
        r["serverErrors"] += s.server_errors
        r["totalMs"] += s.total_ms
        r["maxMs"] = max(r["maxMs"], s.max_ms)
        r["slow"] += s.slow
        if (row := req_daily.get(s.day.isoformat())):
            row["requests"] += s.count
            row["failed"] += s.server_errors
            row["totalMs"] += s.total_ms
    return {
        "days": days, "daily": list(daily.values()), "browser": out(browser), "server": out(server),
        "requests": [{"date": r["date"], "requests": r["requests"], "failed": r["failed"],
                      "avgMs": round(r["totalMs"] / r["requests"], 1) if r["requests"] else None} for r in req_daily.values()],
        "routes": sorted(({**r, "avgMs": round(r["totalMs"] / r["count"], 1) if r["count"] else 0} for r in routes.values()),
                         key=lambda r: -r["count"]),
    }


# ---------- system ----------

@router.get("/system")
def system(days: int = Query(30, ge=1, le=3650), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    since = _since(days)
    runs = list(db.scalars(select(ModelRun).where(ModelRun.created_at >= since).order_by(ModelRun.created_at)))
    daily = {d: {"date": d, "done": 0, "failed": 0, "reused": 0} for d in _days(days)}
    durations, waits = [], []
    for r in runs:
        row = daily.get(_day(r.created_at))
        if r.status == "failed" and row:
            row["failed"] += 1
        if r.status == "done" and r.started_at and r.finished_at:
            seconds = (_aware(r.finished_at) - _aware(r.started_at)).total_seconds()
            if row:
                row["reused" if seconds < 5 else "done"] += 1
            if seconds >= 5:
                durations.append({"at": _iso(r.finished_at), "seconds": seconds})
        if r.started_at:
            waits.append((_aware(r.started_at) - _aware(r.created_at)).total_seconds())
    secs = sorted(d["seconds"] for d in durations)
    names = {u.id: u.display_name for u in db.scalars(select(User))}
    queue = [{"athlete": names.get(r.athlete_id, "?"), "status": r.status, "created": _iso(r.created_at),
              "started": _iso(r.started_at), "heartbeat": _iso(r.heartbeat_at)}
             for r in db.scalars(select(ModelRun).where(ModelRun.status.in_(("queued", "running"))).order_by(ModelRun.created_at))]
    failures = [{"athlete": names.get(r.athlete_id, "?"), "at": _iso(r.finished_at or r.created_at),
                 "error": (r.error or "").strip().splitlines()[-1][:300] if r.error else ""}
                for r in db.scalars(select(ModelRun).where(ModelRun.status == "failed")
                                    .order_by(ModelRun.created_at.desc()).limit(10))]
    tables = {}
    for model in (User, AuthSession, Passkey, CoachLink, TrainingSession, Rep, LactateMeasurement, ModelRun, Feedback,
                  TrainingPhase, TrainingDay, Cycle, Shoe, ResearchSession, UsageEvent, UsageDaily, ApiStat):
        tables[model.__tablename__] = db.scalar(select(func.count()).select_from(model)) or 0
    from . import geo
    return {
        "days": days, "daily": list(daily.values()), "durations": durations,
        "fit": {"median": _median(secs), "p90": secs[min(len(secs) - 1, int(len(secs) * 0.9))] if secs else None,
                "waitMedian": _median(waits), "count": len(runs)},
        "queue": queue, "failures": failures, "tables": tables,
        "lastFit": _iso(db.scalar(select(func.max(ModelRun.finished_at)))),
        "lastHeartbeat": _iso(db.scalar(select(func.max(ModelRun.heartbeat_at)))),
        "watchSync": (d.isoformat() if (d := db.scalar(select(func.max(TrainingDay.date)))) else None),
        "feedbackUnsent": db.scalar(select(func.count()).select_from(Feedback).where(Feedback.sent_at.is_(None))) or 0,
        "geoDatabase": geo._reader() is not None,
    }


# ---------- weekly report (for the operator's own notifications, inside the Docker network) ----------

@internal.get("/admin-report", dependencies=[Depends(service_auth)])
def report(days: int = Query(7, ge=1, le=90), db: Session = Depends(db_dep)):
    """Plain numbers for a weekly message; the wording is up to the caller."""
    since, prev = _since(days), _since(days * 2)
    admins = _admins(db)
    users = [u for u in db.scalars(select(User)) if _real(u) and u.id not in admins]
    events = _events(db, prev)
    cur = [e for e in events if _aware(e.at) >= since]
    old = [e for e in events if _aware(e.at) < since]

    def visits(rows):
        return len({(e.visitor, _day(e.at)) for e in rows if e.kind == "view"})

    act = _activity(db, since)
    segs = Counter(segment(act.get(u.id)) for u in users)
    sessions = db.execute(select(TrainingSession.created_at, TrainingSession.source).where(TrainingSession.created_at >= since)).all()
    runs = db.execute(select(ModelRun.status).where(ModelRun.created_at >= since)).all()
    new = sorted((u for u in users if _aware(u.created_at) >= since), key=lambda u: _aware(u.created_at))
    by_visit: dict[tuple, list] = defaultdict(list)
    for e in cur:
        if e.kind == "view":
            by_visit[(e.visitor, _day(e.at))].append(e)
    sources = Counter(_visit_source(rows) for rows in by_visit.values())
    return {
        "days": days,
        "accounts": len(users), "newAccounts": [{"name": u.display_name or u.email, "confirmed": u.email_verified_at is not None}
                                                for u in new],
        "active": sum(1 for u in users if u.id in act and act[u.id]["days"]),
        "segments": {label: segs.get(k, 0) for k, label in SEGMENTS},
        "visits": visits(cur), "visitsBefore": visits(old),
        "sessions": len(sessions), "sessionsBySource": dict(Counter(s or "web" for _, s in sessions)),
        "fits": dict(Counter(s for (s,) in runs)),
        "errors": {"browser": sum(1 for e in cur if e.kind == "error" and " /api/" not in e.name),
                   "server": sum(1 for e in cur if e.kind == "error" and " /api/" in e.name)},
        "feedback": db.scalar(select(func.count()).select_from(Feedback).where(Feedback.created_at >= since)) or 0,
        "topSources": _top(sources, 3),
        "topPages": _top(Counter(page_label(e)[0] for e in cur if e.kind == "view" and e.user_id), 3),
    }
