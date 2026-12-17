"""Operator statistics: accounts, traffic, feature use, coach groups, system health. Only for admin accounts.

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

from .analytics import parse_agent
from .deps import _aware, current_user, db_dep
from .models import (AuthSession, CoachLink, Cycle, Feedback, LactateMeasurement, ModelRun, Passkey, Rep,
                     ResearchSession, Shoe, TrainingDay, TrainingPhase, TrainingSession, UsageEvent, User)

router = APIRouter(prefix="/api/admin", tags=["admin"])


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
    admins = set(db.scalars(select(User.id).where(User.is_admin)))
    # A visitor code that belonged to an admin that day is the admin, also before signing in.
    admin_visitors = {(e.visitor, _day(e.at)) for e in rows if e.user_id in admins}
    return [e for e in rows if e.user_id not in admins and (e.visitor, _day(e.at)) not in admin_visitors]


def _top(counter: Counter, n: int = 12) -> list[dict]:
    return [{"name": k or "(none)", "count": v} for k, v in counter.most_common(n)]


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
    "POST /api/coaching/invites": "Create coach invite", "POST /api/coaching/invites/accept": "Accept coach invite",
    "POST /api/coaching/requests": "Coach asks athlete", "POST /api/coaching/links/{link_id}/accept": "Accept coach request",
    "DELETE /api/coaching/links/{link_id}": "End coach connection", "POST /api/feedback": "Send feedback",
}


def page_label(event: UsageEvent) -> tuple[str, str]:
    """(feature, area) of a page view."""
    path = event.name
    coach = path.startswith("/athletes/:id")
    if coach:
        path = path[len("/athletes/:id"):] or "/"
    if event.user_id is None and not coach:
        if path in SIGNED_OUT:
            return SIGNED_OUT[path], "Public"
        if path in PAGES and path in {"/privacy", "/imprint"}:
            return PAGES[path], "Public"
    if path.startswith("/insights"):
        tab = path.split("/")[2] if path.count("/") >= 2 else "factors"
        label = f"Insights: {INSIGHT_TABS.get(tab, tab)}"
    elif path.startswith("/admin"):
        label = "Admin"
    else:
        label = PAGES.get(path, path)
    area = "Coach view" if coach else ("Public" if label in {"Privacy policy", "Imprint"} else "App")
    return label, area


def action_label(name: str) -> str:
    return ACTIONS.get(name, name)


# ---------- overview ----------

@router.get("/summary")
def summary(days: int = Query(30, ge=1, le=365), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    now = _now()
    since, prev_since = _since(days), _since(days * 2)
    users = list(db.scalars(select(User)))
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
        else:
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

    # Accounts over all time, per week (Monday).
    weeks: Counter = Counter()
    for u in users:
        d = _local(u.created_at).date()
        weeks[(d - dt.timedelta(days=d.weekday())).isoformat()] += 1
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
            "coaches": len({l.coach_id for l in active_links}), "coached": len({l.athlete_id for l in active_links}),
            "passkeyUsers": db.scalar(select(func.count(func.distinct(Passkey.user_id)))) or 0,
        },
        "active": {"day": active_within(1), "week": active_within(7), "month": active_within(30)},
        "traffic": {"views": sum(1 for e in cur if e.kind == "view"), "viewsPrev": sum(1 for e in prev if e.kind == "view"),
                    "visits": visits(cur), "visitsPrev": visits(prev),
                    "actions": sum(1 for e in cur if e.kind == "action")},
        "content": {
            "sessions": len(session_rows), "sessionsNew": sum(1 for r in session_rows if _aware(r.created_at) >= since),
            "measurements": db.scalar(select(func.count()).select_from(LactateMeasurement)) or 0,
            "reps": db.scalar(select(func.count()).select_from(Rep)) or 0,
            "fits": dict(run_status), "feedback": db.scalar(select(func.count()).select_from(Feedback)) or 0,
            "feedbackNew": db.scalar(select(func.count()).select_from(Feedback).where(Feedback.created_at >= since)) or 0,
            "linksActive": len(active_links), "linksPending": sum(1 for l in links if l.status == "pending"),
            "research": db.scalar(select(func.count(func.distinct(ResearchSession.donor_id)))) or 0,
        },
        "funnel": funnel, "series": series, "growth": growth,
        "recent": [{"id": u.id, "name": u.display_name, "email": u.email, "created": _iso(u.created_at),
                    "verified": u.email_verified_at is not None, "sessions": sessions_by_user[u.id]} for u in recent],
    }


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

@router.get("/traffic")
def traffic(days: int = Query(30, ge=1, le=365), include_admins: bool = False, _: User = Depends(admin_user),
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

    entries, referrers, devices, browsers, oses, langs, tzs, widths = (Counter() for _ in range(8))
    lengths = []
    for rows in visits.values():
        first = rows[0]
        entries[page_label(first)[0]] += 1
        referrers[next((r.referrer for r in rows if r.referrer), "") or "Direct / unknown"] += 1
        devices[first.device] += 1
        browsers[first.browser] += 1
        oses[first.os] += 1
        langs[first.lang or "?"] += 1
        tzs[first.tz or "?"] += 1
        w = (first.props or {}).get("w")
        widths["< 640 px" if w and w < 640 else "640–1023 px" if w and w < 1024 else "1024–1439 px" if w and w < 1440
               else "≥ 1440 px" if w else "?"] += 1
        lengths.append(len(rows))
    return {
        "days": days,
        "daily": [{**r, "visitors": len(r["visitors"])} for r in daily.values()],
        "pages": sorted(({**p, "visitors": len(p["visitors"]), "users": len(p["users"])} for p in pages.values()),
                        key=lambda p: -p["views"]),
        "visits": {"count": len(visits), "pagesPerVisit": round(statistics.mean(lengths), 1) if lengths else 0,
                   "bounce": round(sum(1 for n in lengths if n == 1) / len(lengths), 3) if lengths else 0},
        "entries": _top(entries), "referrers": _top(referrers), "devices": _top(devices), "browsers": _top(browsers),
        "os": _top(oses), "languages": _top(langs), "timezones": _top(tzs), "widths": _top(widths), "heat": heat,
    }


# ---------- features ----------

@router.get("/features")
def features(days: int = Query(30, ge=1, le=365), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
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
        else:
            label = action_label(e.name)
            f = acts.setdefault(label, {"name": label, "route": e.name, "count": 0, "users": set(), "last": None,
                                        "coach": 0, "weekly": Counter()})
            f["count"] += 1
            f["coach"] += e.scope == "coach"
        if e.user_id:
            f["users"].add(e.user_id)
        f["last"] = _iso(e.at)
        f["weekly"][_week(_day(e.at))] += 1

    def out(f):
        return {**f, "users": len(f["users"]), "weekly": [f["weekly"].get(w, 0) for w in weeks]}

    # Sessions by how they arrived, from the sessions themselves (covers the bot and imports too).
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


def _week(day: str) -> str:
    d = dt.date.fromisoformat(day)
    return (d - dt.timedelta(days=d.weekday())).isoformat()


# ---------- users ----------

def _per_user(db: Session) -> dict[str, dict]:
    stats: dict[str, dict] = defaultdict(lambda: {"sessions": 0, "measurements": 0, "lastSession": None,
                                                  "sources": Counter(), "fits": 0, "fitsFailed": 0, "lastFit": None,
                                                  "passkeys": 0, "feedback": 0, "devices": 0, "coaches": 0,
                                                  "athletes": 0, "pendingLinks": 0, "phases": 0, "shoes": 0,
                                                  "cycles": 0, "watchDays": 0})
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
    for link in db.scalars(select(CoachLink)):
        if link.status == "active":
            stats[link.coach_id]["athletes"] += 1
            stats[link.athlete_id]["coaches"] += 1
        else:
            stats[link.coach_id]["pendingLinks"] += 1
    return stats


@router.get("/users")
def users(_: User = Depends(admin_user), db: Session = Depends(db_dep)):
    stats = _per_user(db)
    seen = _last_seen(db)
    month = _since(30)
    activity: dict[str, dict] = defaultdict(lambda: {"views": 0, "actions": 0, "days": set(), "top": Counter()})
    for e in db.scalars(select(UsageEvent).where(UsageEvent.at >= month, UsageEvent.user_id.isnot(None))):
        a = activity[e.user_id]
        a["views" if e.kind == "view" else "actions"] += 1
        a["days"].add(_day(e.at))
        if e.kind == "view":
            a["top"][page_label(e)[0]] += 1
    rows = []
    for u in db.scalars(select(User)):
        s, a = stats[u.id], activity[u.id]
        rows.append({
            "id": u.id, "name": u.display_name, "email": u.email, "isAdmin": u.is_admin, "units": u.units,
            "created": _iso(u.created_at), "verified": u.email_verified_at is not None,
            "consent": u.health_data_consent_at is not None, "lastSeen": _iso(seen.get(u.id)),
            **{k: v for k, v in s.items() if k != "sources"}, "sources": dict(s["sources"]),
            "views30": a["views"], "actions30": a["actions"], "activeDays30": len(a["days"]),
            "topFeatures": [k for k, _ in a["top"].most_common(3)],
        })
    rows.sort(key=lambda r: r["lastSeen"] or "", reverse=True)
    return {"users": rows}


@router.get("/users/{user_id}")
def user_detail(user_id: str, _: User = Depends(admin_user), db: Session = Depends(db_dep)):
    u = db.get(User, user_id)
    if u is None:
        raise HTTPException(status_code=404, detail="Not found.")
    stats = _per_user(db)[u.id]
    events = list(db.scalars(select(UsageEvent).where(UsageEvent.user_id == u.id).order_by(UsageEvent.at)))
    days = _days(90)
    daily = {d: {"date": d, "views": 0, "actions": 0} for d in days}
    feats, acts = Counter(), Counter()
    for e in events:
        if (row := daily.get(_day(e.at))):
            row["views" if e.kind == "view" else "actions"] += 1
        if e.kind == "view":
            feats[page_label(e)[0]] += 1
        else:
            acts[action_label(e.name)] += 1
    months = Counter(d.strftime("%Y-%m") for d in db.scalars(select(TrainingSession.date)
                                                              .where(TrainingSession.athlete_id == u.id)))
    names = {x.id: (x.display_name, x.email) for x in db.scalars(select(User))}
    links = [{"role": "coach" if l.athlete_id == u.id else "athlete",
              "id": l.coach_id if l.athlete_id == u.id else l.athlete_id,
              "name": names.get(l.coach_id if l.athlete_id == u.id else l.athlete_id, ("?", ""))[0],
              "status": l.status, "since": _iso(l.accepted_at or l.created_at)}
             for l in db.scalars(select(CoachLink).where((CoachLink.coach_id == u.id) | (CoachLink.athlete_id == u.id)))]
    devices = []
    for a in db.scalars(select(AuthSession).where(AuthSession.user_id == u.id).order_by(AuthSession.last_seen_at.desc())):
        device, browser, os_name = parse_agent(a.user_agent)
        devices.append({"device": device, "browser": browser, "os": os_name, "signedIn": _iso(a.created_at),
                        "lastSeen": _iso(a.last_seen_at), "expired": _aware(a.expires_at) < _now()})
    runs = [{"status": r.status, "created": _iso(r.created_at),
             "seconds": (_aware(r.finished_at) - _aware(r.started_at)).total_seconds() if r.finished_at and r.started_at else None,
             "error": (r.error or "").splitlines()[0][:200] if r.error else ""}
            for r in db.scalars(select(ModelRun).where(ModelRun.athlete_id == u.id).order_by(ModelRun.created_at.desc()).limit(20))]
    feedback = [{"category": f.category, "message": f.message, "page": f.page, "created": _iso(f.created_at)}
                for f in db.scalars(select(Feedback).where(Feedback.user_id == u.id).order_by(Feedback.created_at.desc()))]
    recent = [{"at": _iso(e.at), "kind": e.kind, "name": page_label(e)[0] if e.kind == "view" else action_label(e.name),
               "scope": e.scope, "device": e.device} for e in reversed(events[-60:])]
    return {
        "user": {"id": u.id, "name": u.display_name, "email": u.email, "isAdmin": u.is_admin, "units": u.units,
                 "created": _iso(u.created_at), "verified": _iso(u.email_verified_at),
                 "consent": _iso(u.health_data_consent_at), "lastSeen": _iso(_last_seen(db).get(u.id))},
        "stats": {**{k: v for k, v in stats.items() if k != "sources"}, "sources": dict(stats["sources"])},
        "daily": list(daily.values()), "features": _top(feats, 20), "actions": _top(acts, 20),
        "sessionMonths": [{"month": m, "count": months[m]} for m in sorted(months)],
        "links": links, "devices": devices, "runs": runs, "feedback": feedback, "recent": recent,
    }


# ---------- coach groups ----------

@router.get("/network")
def network(_: User = Depends(admin_user), db: Session = Depends(db_dep)):
    stats = _per_user(db)
    seen = _last_seen(db)
    links = list(db.scalars(select(CoachLink)))
    connected = {l.coach_id for l in links} | {l.athlete_id for l in links}
    nodes = [{"id": u.id, "name": u.display_name or u.email.split("@")[0], "email": u.email,
              "sessions": stats[u.id]["sessions"], "lastSeen": _iso(seen.get(u.id)),
              "coach": stats[u.id]["athletes"] > 0, "connected": u.id in connected}
             for u in db.scalars(select(User))]
    edges = [{"coach": l.coach_id, "athlete": l.athlete_id, "status": l.status, "since": _iso(l.accepted_at or l.created_at)}
             for l in links]
    return {"nodes": nodes, "edges": edges}


# ---------- system ----------

@router.get("/system")
def system(days: int = Query(30, ge=1, le=365), _: User = Depends(admin_user), db: Session = Depends(db_dep)):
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
                  TrainingPhase, TrainingDay, Cycle, Shoe, ResearchSession, UsageEvent):
        tables[model.__tablename__] = db.scalar(select(func.count()).select_from(model)) or 0
    last_finished = db.scalar(select(func.max(ModelRun.finished_at)))
    last_heartbeat = db.scalar(select(func.max(ModelRun.heartbeat_at)))
    return {
        "days": days, "daily": list(daily.values()), "durations": durations,
        "fit": {"median": statistics.median(secs) if secs else None,
                "p90": secs[min(len(secs) - 1, int(len(secs) * 0.9))] if secs else None,
                "waitMedian": statistics.median(waits) if waits else None, "count": len(runs)},
        "queue": queue, "failures": failures, "tables": tables,
        "lastFit": _iso(last_finished), "lastHeartbeat": _iso(last_heartbeat),
        "watchSync": (d.isoformat() if (d := db.scalar(select(func.max(TrainingDay.date)))) else None),
        "feedbackUnsent": db.scalar(select(func.count()).select_from(Feedback).where(Feedback.sent_at.is_(None))) or 0,
    }
