"""Operator statistics: what is recorded (and what never is), who may see it, and the numbers it shows."""
import datetime as dt

import pytest
from sqlalchemy import select

from conftest import PASSWORD, session_body
from lactate_api import analytics
from lactate_api.analytics import normalize_path, parse_agent, referrer_host
from lactate_api.models import AnalyticsSalt, UsageEvent, User

PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1"
DESKTOP = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36"


@pytest.fixture(autouse=True)
def no_delay(monkeypatch):
    monkeypatch.setattr(analytics, "ACTION_DELAY", 0.0)
    analytics._presence.clear()
    yield
    analytics.flush()


def make_admin(db, make_user, email="admin@example.com"):
    user = make_user(email)
    user.is_admin = True
    db.commit()
    return user


def browser(client_for, user=None, ua=DESKTOP):
    """A client with its own browser (user agent): the tests share one IP address."""
    client = client_for()
    client.headers["user-agent"] = ua
    if user is not None:
        assert client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD}).status_code == 200
    return client


def view(client, path, ua=None, **extra):
    r = client.post("/api/t", json={"path": path, **extra}, headers={"user-agent": ua or client.headers.get("user-agent", DESKTOP)})
    assert r.status_code == 204, r.text


def events(db):
    analytics.flush()
    db.expire_all()
    return list(db.scalars(select(UsageEvent).order_by(UsageEvent.id)))


def test_helpers():
    assert normalize_path("/reset?token=secret#x") == "/reset"
    assert normalize_path("/athletes/0b9c2a4e-1c2d-4e5f-8a9b-0c1d2e3f4a5b/sessions/12/") == "/athletes/:id/sessions/:id"
    assert parse_agent(PHONE) == ("phone", "Safari", "iOS")
    assert parse_agent(DESKTOP) == ("desktop", "Chrome", "Windows")
    assert referrer_host("https://www.google.com/search?q=lactate", "lactate.example.com") == "google.com"
    assert referrer_host("https://lactate.example.com/x", "lactate.example.com") == ""


def test_views_store_no_tokens_ip_or_agent(client_for, db):
    client = client_for()
    view(client, "/verify?token=very-secret", referrer="https://t.co/abc", lang="de-DE", tz="Europe/Berlin", width=390)
    view(client, "/register", ua="Googlebot/2.1 (+http://www.google.com/bot.html)")  # bots are not counted
    rows = events(db)
    assert len(rows) == 1
    e = rows[0]
    assert (e.kind, e.name, e.user_id, e.referrer, e.lang, e.tz, e.props) == \
        ("view", "/verify", None, "t.co", "de", "Europe/Berlin", {"w": 390})
    stored = " ".join(str(getattr(e, c.name)) for c in UsageEvent.__table__.columns)
    assert "secret" not in stored and "testclient" not in stored and "Mozilla" not in stored
    assert len(e.visitor) == 16


def test_visitor_code_changes_with_the_daily_salt(client_for, db):
    client = client_for()
    view(client, "/")
    view(client, "/register")
    first = {e.visitor for e in events(db)}
    assert len(first) == 1
    # A new day: the old salt is gone, the same browser gets a code that can't be linked to yesterday's.
    analytics._salt_cache.clear()
    salt = db.get(AnalyticsSalt, dt.datetime.now(dt.timezone.utc).date())
    db.delete(salt)
    db.add(AnalyticsSalt(day=dt.date(2020, 1, 1), salt="old"))
    db.commit()
    view(client, "/")
    assert events(db)[-1].visitor not in first
    assert db.scalars(select(AnalyticsSalt.day)).all() == [dt.datetime.now(dt.timezone.utc).date()]


def test_actions_are_recorded_with_account_and_scope(client_for, make_user, db):
    athlete = make_user("ath@example.com")
    client = client_for(athlete)  # the sign-in itself is an action of this account
    r = client.post(f"/api/athletes/{athlete.id}/sessions", json=session_body())
    assert r.status_code == 201
    client.post(f"/api/athletes/{athlete.id}/sessions", json={"date": "nope"})  # failed calls are not counted
    names = [(e.kind, e.name, e.user_id, e.scope) for e in events(db)]
    assert names == [("action", "POST /api/auth/login", athlete.id, ""),
                     ("action", "POST /api/athletes/{athlete_id}/sessions", athlete.id, "own")]


def test_only_admins_see_statistics(client_for, make_user, db):
    user = make_user("someone@example.com")
    for path in ("summary", "traffic", "features", "users", f"users/{user.id}", "network", "system"):
        assert client_for(user).get(f"/api/admin/{path}").status_code == 404
        assert client_for().get(f"/api/admin/{path}").status_code == 401
    admin = make_admin(db, make_user)
    me = client_for(admin).get("/api/auth/me").json()["user"]
    assert me["isAdmin"] is True


def test_statistics(client_for, make_user, link, db):
    admin = make_admin(db, make_user)
    coach, athlete, loner = make_user("coach@example.com"), make_user("ath@example.com"), make_user("loner@example.com")
    link(coach, athlete)
    link(coach, loner, status="pending")
    anon = browser(client_for, ua=PHONE)
    view(anon, "/", referrer="https://www.instagram.com/")
    view(anon, "/register")
    a = browser(client_for, athlete, DESKTOP)
    a.post(f"/api/athletes/{athlete.id}/sessions", json=session_body())
    view(a, "/")
    view(a, "/planner")
    view(a, "/insights/curve")
    c = browser(client_for, coach, DESKTOP.replace("Windows NT 10.0", "Macintosh; Intel Mac OS X 15_0"))
    view(c, f"/athletes/{athlete.id}/sessions")
    boss = browser(client_for, admin, "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0")
    view(boss, "/admin")  # the admin's own visits stay out of the numbers

    analytics.flush()
    s = boss.get("/api/admin/summary?days=7").json()
    assert s["accounts"]["total"] == 4 and s["accounts"]["coaches"] == 1 and s["accounts"]["coached"] == 1
    assert s["content"]["sessions"] == 1 and s["content"]["linksPending"] == 1
    assert s["funnel"][0] == {"step": "Visitors", "count": 3}
    assert s["funnel"][1]["count"] == 1
    assert len(s["series"]) == 7 and s["series"][-1]["views"] == 6
    assert s["growth"][-1]["total"] == 4

    t = boss.get("/api/admin/traffic?days=7").json()
    pages = {p["name"]: p for p in t["pages"]}
    assert set(pages) == {"Sign-in page", "Sign-up page", "Overview", "Planner", "Insights: Lactate curve", "Session list"}
    assert pages["Session list"]["area"] == "Coach view"
    assert {"name": "instagram.com", "count": 1} in t["referrers"]
    assert t["visits"]["count"] == 3
    assert sum(map(sum, t["heat"])) == 6
    with_admin = boss.get("/api/admin/traffic?days=7&include_admins=true").json()
    assert "Admin" in {p["name"] for p in with_admin["pages"]}

    f = boss.get("/api/admin/features?days=7").json()
    actions = {x["name"]: x for x in f["actions"]}
    assert actions["Log session"]["count"] == 1 and actions["Sign in (password)"]["users"] == 2
    assert {x["name"] for x in f["features"]} >= {"Planner", "Insights: Lactate curve"}
    assert f["sessionSources"][0]["total"] == 1

    rows = {r["email"]: r for r in boss.get("/api/admin/users").json()["users"]}
    assert rows["ath@example.com"]["sessions"] == 1 and rows["ath@example.com"]["measurements"] == 1
    assert rows["coach@example.com"]["athletes"] == 1 and rows["coach@example.com"]["pendingLinks"] == 1
    assert "Planner" in rows["ath@example.com"]["topFeatures"]

    d = boss.get(f"/api/admin/users/{athlete.id}").json()
    assert d["stats"]["sessions"] == 1 and d["links"][0]["role"] == "coach"
    assert d["sessionMonths"] == [{"month": "2026-12", "count": 1}]
    assert d["devices"][0]["browser"] == "Chrome"
    assert "mmol" not in str(d)  # counts only, no lactate values

    n = boss.get("/api/admin/network").json()
    assert {(e["coach"], e["athlete"], e["status"]) for e in n["edges"]} == \
        {(coach.id, athlete.id, "active"), (coach.id, loner.id, "pending")}
    assert next(x for x in n["nodes"] if x["id"] == coach.id)["coach"] is True

    sysinfo = boss.get("/api/admin/system").json()
    assert sysinfo["tables"]["users"] == 4 and sysinfo["queue"]


def test_deleting_the_account_deletes_its_events(client_for, make_user, db):
    user = make_user("gone@example.com")
    client = client_for(user)
    view(client, "/planner")
    assert {e.user_id for e in events(db)} == {user.id}
    r = client.post("/api/auth/delete-account", json={"password": PASSWORD})
    assert r.status_code == 200, r.text
    rows = events(db)
    assert all(e.user_id is None for e in rows)
    assert [e.name for e in rows] == ["POST /api/auth/delete-account"]
    assert db.scalar(select(User).where(User.email == "gone@example.com")) is None


def test_export_contains_own_usage(client_for, make_user, db):
    user = make_user("me@example.com")
    client = client_for(user)
    view(client, "/planner")
    analytics.flush()
    usage = client.get("/api/auth/export").json()["usage_statistics"]
    assert [u["name"] for u in usage] == ["POST /api/auth/login", "/planner"]


# ---------- second round: events, places, engagement, errors, live, report ----------

def test_events_campaigns_places_and_coach_views(client_for, make_user, link, db, monkeypatch):
    from lactate_api import geo
    monkeypatch.setattr(geo, "lookup", lambda ip: {"country": "DE", "city": "Nuremberg", "lat": 49.45, "lon": 11.07})
    coach, athlete = make_user("coach@example.com"), make_user("ath@example.com")
    link(coach, athlete)
    c = browser(client_for, coach)
    view(c, f"/athletes/{athlete.id}/planner")
    view(c, "/", search="?utm_source=Instagram&utm_campaign=launch&token=secret")
    c.post("/api/t", json={"path": "/sessions/new", "event": "form.saved",
                           "props": {"mode": "new", "seconds": 95.5, "watch": True, "note": {"nested": 1}, "x" * 40: 1}})
    c.post("/api/t", json={"path": "/planner", "event": "error.js", "props": {"message": "TypeError: x is undefined"}})
    c.post("/api/t", json={"path": "/planner", "event": "ping"})  # presence only
    c.post("/api/t", json={"path": "/", "event": "Bad Name!"})  # ignored
    rows = [e for e in events(db) if e.kind != "action"]
    assert [(e.kind, e.name) for e in rows] == [("view", "/athletes/:id/planner"), ("view", "/"),
                                                ("event", "form.saved"), ("error", "error.js")]
    assert rows[0].props == {"athlete": athlete.id} and rows[0].scope == "coach"
    assert rows[1].props["utm"] == {"source": "instagram", "campaign": "launch"}
    assert "secret" not in str(rows[1].props)
    assert rows[2].props == {"mode": "new", "seconds": 95.5, "watch": True, "path": "/sessions/new"}
    assert (rows[0].country, rows[0].city, rows[0].lat) == ("DE", "Nuremberg", 49.45)


def test_engagement_segments_cohorts_and_form(client_for, make_user, link, db):
    admin = make_admin(db, make_user)
    both, logs, looks, idle = (make_user(f"{n}@example.com") for n in ("both", "logs", "looks", "idle"))
    for user, log, look in ((both, True, True), (logs, True, False), (looks, False, True)):
        c = browser(client_for, user, DESKTOP + " " + user.email.split("@")[0][::-1])
        if log:
            assert c.post(f"/api/athletes/{user.id}/sessions", json=session_body()).status_code == 201
        if look:
            view(c, "/planner")
            view(c, "/insights/curve")
    c = browser(client_for, both, DESKTOP + "form")
    for event, props in (("form.open", {"mode": "new"}), ("form.step", {"mode": "new", "step": 1}),
                         ("form.step", {"mode": "new", "step": 2}), ("form.saved", {"mode": "new", "seconds": 80, "quick": True}),
                         ("form.open", {"mode": "new"}), ("form.abandoned", {"mode": "new", "step": 0, "seconds": 5})):
        c.post("/api/t", json={"path": "/sessions/new", "event": event, "props": props})
    boss = browser(client_for, admin, "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0")
    analytics.flush()
    e = boss.get("/api/admin/engagement?days=30").json()
    seg = {s["key"]: {u["name"] for u in s["users"]} for s in e["segments"]}
    assert seg["both"] == {"both"} and seg["logs"] == {"logs"} and seg["looks"] == {"looks"} and seg["idle"] == {"idle"}
    tools = dict(zip(e["tools"]["names"], e["tools"]["bySegment"]["both"]))
    assert tools["Planner"] == 1 and tools["Insights: Lactate curve"] == 1
    cohort = e["cohorts"]["logged"][-1]
    assert cohort["size"] == 4 and cohort["values"][-1] == 0.5  # 2 of 4 new accounts logged this week
    assert e["regularity"][1]["count"] == 2
    f = e["form"]
    assert (f["opened"], f["step2"], f["step3"], f["saved"], f["abandoned"]) == (2, 1, 1, 1, 1)
    assert f["medianSeconds"] == 80 and f["helpers"]["quick"] == 1 and f["abandonedAt"][0]["count"] == 1
    ttv = {s["key"]: s for s in e["timeToValue"]["steps"]}
    assert ttv["session"]["buckets"][0]["count"] == 2 and ttv["fit"]["buckets"][-1]["count"] == 4
    rows = {r["email"]: r for r in boss.get("/api/admin/users").json()["users"]}
    assert rows["both@example.com"]["segment"] == "both" and rows["idle@example.com"]["segment"] == "idle"


def test_errors_timings_live_and_rollup(client_for, make_user, db):
    admin = make_admin(db, make_user)
    user = make_user("u@example.com")
    c = browser(client_for, user)
    view(c, "/planner")
    c.post("/api/t", json={"path": "/planner", "event": "error.js", "props": {"message": "Boom"}})
    c.get("/api/athletes/nope/sessions")  # 404
    boss = browser(client_for, admin, "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0")
    analytics.flush()
    err = boss.get("/api/admin/errors?days=7").json()
    assert err["browser"][0]["name"] == "Boom" and err["browser"][0]["pages"][0]["name"] == "Planner"
    routes = {r["name"]: r for r in err["routes"]}
    assert routes["GET /api/athletes/{athlete_id}/sessions"]["clientErrors"] == 1
    assert routes["POST /api/auth/login"]["count"] >= 1
    live = boss.get("/api/admin/live").json()
    assert [p["name"] for p in live["online"]] == ["u"] and live["online"][0]["page"] == "Planner"
    # A year later the events are folded into daily totals.
    old = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=400)
    db.add(UsageEvent(at=old, kind="view", name="/planner", visitor="v1", scope=""))
    db.add(UsageEvent(at=old, kind="view", name="/planner", visitor="v2", scope=""))
    db.commit()
    assert analytics.roll_up(db, dt.datetime.now(dt.timezone.utc) - analytics.RETENTION) == 2
    db.commit()
    from lactate_api.models import UsageDaily
    row = db.scalars(select(UsageDaily)).one()
    assert (row.count, row.visitors, row.name) == (2, 2, "/planner")
    s = boss.get("/api/admin/traffic?days=730").json()
    assert sum(d["signedOut"] for d in s["daily"]) >= 2


def test_managed_athletes_in_network_and_report(client_for, make_user, db, settings):
    import dataclasses, hashlib
    from fastapi.testclient import TestClient
    from lactate_api.app import create_app
    admin = make_admin(db, make_user)
    coach = make_user("coach@example.com")
    c = browser(client_for, coach)
    aid = c.post("/api/coaching/athletes", json={"name": "Mia", "consent": True}).json()["athlete"]["id"]
    boss = browser(client_for, admin, "Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0")
    n = boss.get("/api/admin/network").json()
    assert {"coach": coach.id, "athlete": aid, "status": "managed"}.items() <= next(e for e in n["edges"] if e["athlete"] == aid).items()
    assert next(x for x in n["nodes"] if x["id"] == aid)["managed"] is True
    s = boss.get("/api/admin/summary").json()
    assert s["accounts"]["total"] == 2 and s["accounts"]["managed"] == 1 and s["accounts"]["coaches"] == 1
    rows = {r["id"]: r for r in boss.get("/api/admin/users").json()["users"]}
    assert rows[aid]["managedBy"] == "coach" and rows[aid]["email"] == ""

    token = "report-token"
    internal = TestClient(create_app(dataclasses.replace(settings, internal_token_hash=hashlib.sha256(token.encode()).hexdigest())))
    assert internal.get("/internal/admin-report").status_code == 404
    r = internal.get("/internal/admin-report", headers={"Authorization": f"Bearer {token}"}).json()
    assert r["accounts"] == 1 and r["newAccounts"] == [{"name": "coach", "confirmed": True}]


def test_geo_reads_both_record_layouts(monkeypatch):
    from lactate_api import geo

    class Fake:
        def __init__(self, rec):
            self.rec = rec

        def get(self, ip):
            return self.rec

    flat = {"city": "Nuremberg", "country_code": "DE", "latitude": 49.4543, "longitude": 11.0746}
    nested = {"city": {"names": {"en": "Vienna"}}, "country": {"iso_code": "AT"}, "location": {"latitude": 48.2082, "longitude": 16.3738}}
    monkeypatch.setattr(geo, "_reader", lambda version=4: Fake(flat if version == 4 else nested))
    assert geo.lookup("2.31.61.2") == {"country": "DE", "city": "Nuremberg", "lat": 49.45, "lon": 11.07}
    assert geo.lookup("2a01:4f8::1") == {"country": "AT", "city": "Vienna", "lat": 48.21, "lon": 16.37}
    assert geo.lookup("10.0.0.1") == {}
