from conftest import session_body
from sqlalchemy import select

from lactate_api.models import ModelRun


def test_create_list_update_delete(make_user, client_for, db):
    user = make_user("a@example.com")
    client = client_for(user)
    base = f"/api/athletes/{user.id}/sessions"
    r = client.post(base, json=session_body())
    assert r.status_code == 201, r.text
    session = r.json()["session"]
    assert session["shoe"] == "Racer" and session["reps"][0]["rest_type"] == "Stand"
    assert len(client.get(base).json()["sessions"]) == 1
    assert client.post(base, json=session_body()).status_code == 409  # same date + AM

    r = client.put(f"{base}/{session['id']}", json=session_body(after_rep=2, shoe=None))
    assert r.status_code == 200 and r.json()["session"]["measurements"][0]["after_rep"] == 2
    assert r.json()["session"]["shoe"] is None
    assert client.delete(f"{base}/{session['id']}").status_code == 200
    assert client.get(base).json()["sessions"] == []
    # one queued fit at a time
    assert len(db.scalars(select(ModelRun).where(ModelRun.status == "queued")).all()) == 1


def test_measured_rep_needs_distance_and_time(make_user, client_for):
    user = make_user("a@example.com")
    body = session_body(after_rep=4)
    r = client_for(user).post(f"/api/athletes/{user.id}/sessions", json=body)
    assert r.status_code == 422 and "rep 4" in r.text


def test_consent_needed_before_storing(make_user, client_for):
    user = make_user("a@example.com", consent=False)
    client = client_for(user)
    assert client.post(f"/api/athletes/{user.id}/sessions", json=session_body()).status_code == 403
    client.patch("/api/auth/me", json={"healthDataConsent": True})
    assert client.post(f"/api/athletes/{user.id}/sessions", json=session_body()).status_code == 201


def test_other_users_data_is_invisible(make_user, client_for):
    owner, stranger = make_user("owner@example.com"), make_user("stranger@example.com")
    own = client_for(owner)
    sid = own.post(f"/api/athletes/{owner.id}/sessions", json=session_body()).json()["session"]["id"]
    other = client_for(stranger)
    for path in (f"/api/athletes/{owner.id}/sessions", f"/api/athletes/{owner.id}/sessions/{sid}",
                 f"/api/athletes/{owner.id}/analysis", f"/api/athletes/{owner.id}/shoes",
                 f"/api/athletes/{owner.id}/cycles"):
        assert other.get(path).status_code == 404, path
    assert other.put(f"/api/athletes/{owner.id}/sessions/{sid}", json=session_body()).status_code == 404
    assert other.delete(f"/api/athletes/{owner.id}/sessions/{sid}").status_code == 404
    # the stranger's own id with the owner's session id
    assert other.get(f"/api/athletes/{stranger.id}/sessions/{sid}").status_code == 404
    assert other.delete(f"/api/athletes/{stranger.id}/sessions/{sid}").status_code == 404
    assert client_for().get(f"/api/athletes/{owner.id}/sessions").status_code == 401


def test_coach_reads_but_cannot_write(make_user, client_for, link):
    athlete, coach = make_user("athlete@example.com"), make_user("coach@example.com")
    sid = client_for(athlete).post(f"/api/athletes/{athlete.id}/sessions",
                                   json=session_body()).json()["session"]["id"]
    coach_client = client_for(coach)
    assert coach_client.get(f"/api/athletes/{athlete.id}/sessions").status_code == 404
    link(coach, athlete, status="pending")
    assert coach_client.get(f"/api/athletes/{athlete.id}/sessions").status_code == 404


def test_active_coach(make_user, client_for, link):
    athlete, coach = make_user("athlete@example.com"), make_user("coach@example.com")
    sid = client_for(athlete).post(f"/api/athletes/{athlete.id}/sessions",
                                   json=session_body()).json()["session"]["id"]
    link(coach, athlete)
    coach_client = client_for(coach)
    assert len(coach_client.get(f"/api/athletes/{athlete.id}/sessions").json()["sessions"]) == 1
    ids = [a["id"] for a in coach_client.get("/api/athletes").json()["athletes"]]
    assert ids == [coach.id, athlete.id]
    assert coach_client.delete(f"/api/athletes/{athlete.id}/sessions/{sid}").status_code == 403


def test_internal_workouts(make_user, settings, db):
    import hashlib

    from fastapi.testclient import TestClient

    from lactate_api.app import create_app
    from lactate_api.settings import Settings

    user = make_user("a@example.com")
    token = "service-token"
    s = Settings(database_url=settings.database_url, domain="localhost", secure_cookies=False,
                 internal_token_hash=hashlib.sha256(token.encode()).hexdigest())
    client = TestClient(create_app(s))
    body = {"athlete_email": "A@example.com", "session": session_body(strava_activity_id="999")}
    assert client.post("/internal/workouts", json=body).status_code == 404
    assert client.post("/internal/workouts", json=body, headers={"Authorization": "Bearer wrong"}).status_code == 404
    auth = {"Authorization": f"Bearer {token}"}
    r = client.post("/internal/workouts", json=body, headers=auth)
    assert r.status_code == 200 and r.json()["created"] is True and r.json()["session"]["source"] == "bot"
    # corrected version of the same activity replaces it, even on another date
    body["session"] = session_body(date="2026-12-02", strava_activity_id="999", after_rep=2)
    r = client.post("/internal/workouts", json=body, headers=auth)
    assert r.json()["created"] is False and r.json()["session"]["date"] == "2026-12-02"
    sessions = TestClient(create_app(settings))
    sessions.post("/api/auth/login", json={"email": user.email, "password": "correct horse battery"})
    assert len(sessions.get(f"/api/athletes/{user.id}/sessions").json()["sessions"]) == 1
    body["athlete_email"] = "nobody@example.com"
    assert client.post("/internal/workouts", json=body, headers=auth).status_code == 404


def test_internal_disabled_without_hash(client_for):
    assert client_for().post("/internal/workouts", json={}, headers={"Authorization": "Bearer x"}).status_code == 404


def test_label_race_flag_and_earlier_session(make_user, client_for):
    user = make_user("a@example.com")
    c = client_for(user)
    base = f"/api/athletes/{user.id}/sessions"
    s = c.post(base, json=session_body(workout_type=None, earlier_hard_session=True)).json()["session"]
    assert s["label"] == "3×1000 m / 60 s" and s["is_race"] is False and s["earlier_hard_session"] is True
    # the bot still sends the old types: "Race" becomes the flag
    s = c.post(base, json=session_body(date="2026-12-02", workout_type="Race")).json()["session"]
    assert s["is_race"] is True and s["earlier_hard_session"] is None
    # older data with only the measured rep: named by the rep length, not the old type
    old = session_body(date="2026-12-03", reps=[{"number": 3, "distance_m": 1000, "duration_s": 203}])
    assert c.post(base, json=old).json()["session"]["label"] == "1000 m reps"
