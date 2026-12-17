from sqlalchemy import select

from conftest import PASSWORD, session_body
from lactate_api.models import CoachLink, TrainingSession, User


def _create(client, name="Mia", consent=True):
    return client.post("/api/coaching/athletes", json={"name": name, "consent": consent})


def test_coach_creates_and_fills_a_managed_athlete(client_for, make_user, db):
    coach = make_user("coach@example.com")
    c = client_for(coach)
    assert _create(c, consent=False).status_code == 400
    r = _create(c)
    assert r.status_code == 201
    aid = r.json()["athlete"]["id"]
    listed = {a["id"]: a for a in c.get("/api/athletes").json()["athletes"]}
    assert listed[aid]["managed"] is True and listed[aid]["displayName"] == "Mia"
    assert c.post(f"/api/athletes/{aid}/sessions", json=session_body()).status_code == 201
    assert len(c.get(f"/api/athletes/{aid}/sessions").json()["sessions"]) == 1
    overview = c.get("/api/coaching/overview").json()["athletes"]
    assert overview[0]["managed"] is True and overview[0]["sessions"] == 1
    links = c.get("/api/coaching/links").json()["myAthletes"]
    assert links[0]["email"] == "" and links[0]["managed"] is True
    athlete = db.get(User, aid)
    assert athlete.password_hash is None and athlete.email.endswith("@athletes.invalid")


def test_others_cannot_touch_a_managed_athlete(client_for, make_user, link):
    coach = make_user("coach@example.com")
    aid = _create(client_for(coach)).json()["athlete"]["id"]
    other = make_user("other@example.com")
    o = client_for(other)
    assert o.get(f"/api/athletes/{aid}/sessions").status_code == 404
    assert o.post(f"/api/athletes/{aid}/sessions", json=session_body()).status_code == 404
    assert o.delete(f"/api/coaching/athletes/{aid}").status_code == 404
    assert o.put(f"/api/coaching/athletes/{aid}", json={"name": "X"}).status_code == 404


def test_coach_still_only_reads_athletes_with_accounts(client_for, make_user, link):
    coach, athlete = make_user("coach@example.com"), make_user("ath@example.com")
    link(coach, athlete)
    assert client_for(coach).post(f"/api/athletes/{athlete.id}/sessions", json=session_body()).status_code == 403


def test_managed_athlete_rename_delete_and_no_unlinking(client_for, make_user, db):
    coach = make_user("coach@example.com")
    c = client_for(coach)
    aid = _create(c).json()["athlete"]["id"]
    c.post(f"/api/athletes/{aid}/sessions", json=session_body())
    assert c.put(f"/api/coaching/athletes/{aid}", json={"name": "Mia K."}).status_code == 200
    link_id = c.get("/api/coaching/links").json()["myAthletes"][0]["id"]
    assert c.delete(f"/api/coaching/links/{link_id}").status_code == 400
    assert c.delete(f"/api/coaching/athletes/{aid}").status_code == 200
    db.expire_all()
    assert db.get(User, aid) is None
    assert db.scalars(select(TrainingSession)).all() == []
    assert db.scalars(select(CoachLink)).all() == []


def test_managed_athletes_go_with_the_coach_account(client_for, make_user, db):
    coach = make_user("coach@example.com")
    c = client_for(coach)
    aid = _create(c).json()["athlete"]["id"]
    assert c.post("/api/auth/delete-account", json={"password": PASSWORD}).status_code == 200
    db.expire_all()
    assert db.get(User, aid) is None


def test_managed_athlete_cannot_sign_in(client_for, make_user, db):
    coach = make_user("coach@example.com")
    aid = _create(client_for(coach)).json()["athlete"]["id"]
    email = db.get(User, aid).email
    assert client_for().post("/api/auth/login", json={"email": email, "password": PASSWORD}).status_code in (400, 401)
