import re

from conftest import PASSWORD, session_body
from sqlalchemy import select

from lactate_api.models import TrainingSession, User


def link_token(msg):
    return re.search(r"token=([\w-]+)", msg.get_content()).group(1)


def test_register_verify_login(client_for, outbox, db):
    c = client_for()
    assert c.get("/api/config").json()["registrationOpen"] is True
    body = {"email": "New@Example.com", "password": "long enough pw", "displayName": "New", "acceptPrivacy": True}
    assert c.post("/api/auth/register", json={**body, "acceptPrivacy": False}).status_code == 400
    assert c.post("/api/auth/register", json={**body, "password": "short"}).status_code == 400
    assert c.post("/api/auth/register", json=body).status_code == 202
    assert len(outbox) == 1 and outbox[0]["To"] == "new@example.com"
    r = c.post("/api/auth/login", json={"email": "new@example.com", "password": "long enough pw"})
    assert r.status_code == 403 and r.json()["detail"] == "unverified"
    token = link_token(outbox[0])
    r = c.post("/api/auth/verify", json={"token": token})
    assert r.status_code == 200 and c.get("/api/auth/me").json()["user"]["email"] == "new@example.com"
    assert c.post("/api/auth/verify", json={"token": token}).status_code == 400  # single use
    # signing up again with a confirmed address only sends a notice
    c.post("/api/auth/register", json=body)
    assert outbox[-1]["Subject"] == "You already have an account"
    assert db.scalar(select(User).where(User.email == "new@example.com")).health_data_consent_at is None


def test_registration_closed_without_mail(settings, client_for):
    from fastapi.testclient import TestClient

    from lactate_api.app import create_app
    from lactate_api.settings import Settings

    closed = TestClient(create_app(Settings(database_url=settings.database_url, domain="localhost", secure_cookies=False)))
    assert closed.get("/api/config").json() == {"registrationOpen": False, "operator": None, "mailProvider": None,
                                                "strava": {"status": "pending", "used": 0, "capacity": 10}}
    r = closed.post("/api/auth/register", json={"email": "a@b.cd", "password": "long enough pw", "acceptPrivacy": True})
    assert r.status_code == 403


def test_strava_status():
    from lactate_api.routes_account import strava_status
    from lactate_api.settings import Settings

    assert strava_status(Settings(strava_client_id=""))["status"] == "pending"
    assert strava_status(Settings(strava_client_id="1", strava_capacity=10), connected=3) == {"status": "open", "used": 3, "capacity": 10}
    assert strava_status(Settings(strava_client_id="1", strava_capacity=10), connected=10)["status"] == "full"


def test_forgot_and_reset(make_user, client_for, outbox):
    user = make_user("a@example.com")
    c = client_for()
    assert c.post("/api/auth/forgot", json={"email": "nobody@example.com"}).status_code == 202
    assert outbox == []
    c.post("/api/auth/forgot", json={"email": "a@example.com"})
    token = link_token(outbox[0])
    assert c.post("/api/auth/reset", json={"token": token, "password": "x"}).status_code == 400
    assert c.post("/api/auth/reset", json={"token": token, "password": "brand new password"}).status_code == 200
    fresh = client_for()
    assert fresh.post("/api/auth/login", json={"email": user.email, "password": PASSWORD}).status_code == 401
    assert fresh.post("/api/auth/login", json={"email": user.email, "password": "brand new password"}).status_code == 200


def test_export_and_delete(make_user, client_for, db):
    user = make_user("a@example.com")
    c = client_for(user)
    c.post(f"/api/athletes/{user.id}/sessions", json=session_body())
    data = c.get("/api/auth/export").json()
    assert data["account"]["email"] == "a@example.com" and len(data["sessions"]) == 1
    assert c.post("/api/auth/delete-account", json={"password": "wrong"}).status_code == 401
    assert c.post("/api/auth/delete-account", json={"password": PASSWORD}).status_code == 200
    db.expire_all()
    assert db.scalar(select(User).where(User.email == "a@example.com")) is None
    assert db.scalars(select(TrainingSession)).all() == []
    assert c.get("/api/auth/me").status_code == 401


def test_coach_invite_link(make_user, client_for):
    athlete, coach = make_user("athlete@example.com"), make_user("coach@example.com")
    a, c = client_for(athlete), client_for(coach)
    a.post(f"/api/athletes/{athlete.id}/sessions", json=session_body())
    url = a.post("/api/coaching/invites").json()["url"]
    token = url.split("token=")[1]
    assert a.post("/api/coaching/invites/accept", json={"token": token}).status_code == 400  # own link
    assert c.get(f"/api/athletes/{athlete.id}/sessions").status_code == 404
    assert c.post("/api/coaching/invites/accept", json={"token": token}).status_code == 200
    assert len(c.get(f"/api/athletes/{athlete.id}/sessions").json()["sessions"]) == 1
    assert c.post("/api/coaching/invites/accept", json={"token": token}).status_code == 400  # used
    assert [x["name"] for x in c.get("/api/coaching/overview").json()["athletes"]] == ["athlete"]
    # the athlete ends it
    link_id = a.get("/api/coaching/links").json()["myCoaches"][0]["id"]
    assert a.delete(f"/api/coaching/links/{link_id}").status_code == 200
    assert c.get(f"/api/athletes/{athlete.id}/sessions").status_code == 404


def test_invite_survives_sign_up_on_another_device(make_user, client_for, outbox):
    athlete = make_user("athlete@example.com")
    invite = client_for(athlete).post("/api/coaching/invites").json()["url"].split("token=")[1]
    c = client_for()
    body = {"email": "coach@example.com", "password": "long enough pw", "acceptPrivacy": True}
    assert c.post("/api/auth/register", json={**body, "invite": "bad token!"}).status_code == 422
    assert c.post("/api/auth/register", json={**body, "invite": invite}).status_code == 202
    text = outbox[-1].get_content()
    assert f"&invite={invite}" in text
    assert c.post("/api/auth/verify", json={"token": link_token(outbox[-1])}).status_code == 200
    assert c.post("/api/coaching/invites/accept", json={"token": re.search(r"invite=([\w-]+)", text).group(1)}).status_code == 200
    assert c.get(f"/api/athletes/{athlete.id}/sessions").status_code == 200
    # signing up again with a known address points to the invite instead
    c.post("/api/auth/register", json={**body, "invite": invite})
    assert outbox[-1]["Subject"] == "You already have an account" and f"/coach-invite?token={invite}" in outbox[-1].get_content()


def test_coach_request_needs_acceptance(make_user, client_for, outbox):
    athlete, coach, other = make_user("athlete@example.com"), make_user("coach@example.com"), make_user("x@example.com")
    a, c = client_for(athlete), client_for(coach)
    assert c.post("/api/coaching/requests", json={"email": "nobody@example.com"}).status_code == 202
    assert c.post("/api/coaching/requests", json={"email": "athlete@example.com"}).status_code == 202
    assert outbox[-1]["To"] == "athlete@example.com"
    assert c.get(f"/api/athletes/{athlete.id}/sessions").status_code == 404  # pending
    link_id = a.get("/api/coaching/links").json()["myCoaches"][0]["id"]
    # a third user can't accept it
    assert client_for(other).post(f"/api/coaching/links/{link_id}/accept").status_code == 404
    assert c.post(f"/api/coaching/links/{link_id}/accept").status_code == 404  # nor the coach
    assert a.post(f"/api/coaching/links/{link_id}/accept").status_code == 200
    assert c.get(f"/api/athletes/{athlete.id}/sessions").status_code == 200


def test_delete_with_research_donation(make_user, client_for, db):
    from lactate_api.models import ResearchSession

    user = make_user("a@example.com")
    c = client_for(user)
    body = session_body()
    body.update(notes="felt great", strava_activity_id="123456")
    assert c.post(f"/api/athletes/{user.id}/sessions", json=body).status_code == 201
    other = make_user("b@example.com")
    client_for(other).post("/api/auth/delete-account", json={"password": PASSWORD})  # no donation
    assert c.post("/api/auth/delete-account", json={"password": PASSWORD, "donateForResearch": True}).status_code == 200
    db.expire_all()
    rows = db.scalars(select(ResearchSession)).all()
    assert len(rows) == 1
    row = rows[0]
    assert row.sequence == 1 and len(row.month) == 7
    assert not {"date", "notes", "strava_activity_id", "id", "source"} & set(row.data)
    assert row.data["reps"] and row.data["measurements"]
    assert "a@example.com" not in str(row.data) and "felt great" not in str(row.data)
    assert db.scalar(select(User).where(User.email == "a@example.com")) is None


def test_password_rules():
    from lactate_api.security import password_problem

    for weak in ("short pw", "Password2026!", "123456789012", "qwertzuiop12", "aaaaaaaaaaaa"):
        assert password_problem(weak), weak
    assert password_problem("jane.runner2026", "jane.runner@example.com", "Jane")  # own name and address
    for fine in ("maple river candle north", "Tr4ining!Zone7x", "long enough pw"):
        assert password_problem(fine) is None, fine


def test_weak_password_is_refused_and_reset_link_stays_valid(make_user, client_for, outbox):
    make_user("a@example.com")
    c = client_for()
    c.post("/api/auth/forgot", json={"email": "a@example.com"})
    token = link_token(outbox[-1])
    r = c.post("/api/auth/reset", json={"token": token, "password": "Password2026!"})
    assert r.status_code == 400 and "guess" in r.json()["detail"]
    assert c.post("/api/auth/reset", json={"token": token, "password": "maple river candle north"}).status_code == 200
