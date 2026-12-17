import datetime as dt

from conftest import session_body
from sqlalchemy import select

from lactate_api import training
from lactate_api.models import ModelRun, TrainingDay, TrainingPhase

SUMMARY = {"headline": "x", "status": {"current": {"2.0": {"median": 200.0}}}}


def _done_run(db, athlete_id):
    db.add(ModelRun(athlete_id=athlete_id, status="done", summary=SUMMARY,
                    started_at=dt.datetime.now(dt.timezone.utc), finished_at=dt.datetime.now(dt.timezone.utc)))
    db.commit()


def test_phases_crud_and_correction(make_user, client_for, db, monkeypatch):
    monkeypatch.setattr(training, "today", lambda: dt.date(2026, 12, 21))
    user = make_user("a@example.com")
    c = client_for(user)
    c.post(f"/api/athletes/{user.id}/sessions", json=session_body(date="2026-11-18"))
    _done_run(db, user.id)
    base = f"/api/athletes/{user.id}/phases"
    # no break entered: nothing to correct
    corr = c.get(f"/api/athletes/{user.id}/analysis").json()["correction"]
    assert corr["since"] == "2026-11-18" and corr["median_s"] == 0 and corr["basis"] == "phases"
    assert c.post(base, json={"kind": "break", "start_date": "2026-12-10", "end_date": "2026-12-01"}).status_code == 400
    assert c.post(base, json={"kind": "nap", "start_date": "2026-12-01"}).status_code == 422
    phase = c.post(base, json={"kind": "break", "start_date": "2026-12-07", "end_date": "2026-12-20",
                               "note": "flu"}).json()["phase"]
    corr = c.get(f"/api/athletes/{user.id}/analysis").json()["correction"]
    assert 3 < corr["median_s"] < corr["hi_s"] and corr["phases"][0]["note"] == "flu"  # counts at once, no new fit
    r = c.put(f"{base}/{phase['id']}", json={"kind": "easy", "start_date": "2026-12-07", "end_date": "2026-12-20"})
    assert r.json()["phase"]["kind"] == "easy"
    assert 0 < c.get(f"/api/athletes/{user.id}/analysis").json()["correction"]["median_s"] < corr["median_s"]
    assert c.post(base, json={"kind": "reduced", "start_date": "2026-12-01"}).status_code == 422
    assert c.get(f"/api/athletes/{user.id}/training").json()["phases"][0]["id"] == phase["id"]
    assert c.delete(f"{base}/{phase['id']}").status_code == 200
    assert c.get(f"/api/athletes/{user.id}/training").json()["phases"] == []


def test_phases_of_others_and_coach(make_user, client_for, db, link):
    athlete, coach, other = make_user("a@example.com"), make_user("c@example.com"), make_user("o@example.com")
    pid = client_for(athlete).post(f"/api/athletes/{athlete.id}/phases",
                                   json={"kind": "break", "start_date": "2026-12-01"}).json()["phase"]["id"]
    link(coach, athlete)
    coach_client, other_client = client_for(coach), client_for(other)
    assert len(coach_client.get(f"/api/athletes/{athlete.id}/training").json()["phases"]) == 1
    assert coach_client.post(f"/api/athletes/{athlete.id}/phases", json={"kind": "break", "start_date": "2026-12-01"}).status_code == 403
    assert coach_client.delete(f"/api/athletes/{athlete.id}/phases/{pid}").status_code == 403
    assert other_client.get(f"/api/athletes/{athlete.id}/training").status_code == 404
    assert other_client.delete(f"/api/athletes/{other.id}/phases/{pid}").status_code == 404


def test_cycle_update(make_user, client_for):
    user = make_user("a@example.com")
    c = client_for(user)
    cid = c.post(f"/api/athletes/{user.id}/cycles", json={"label": "XC", "start_date": "2026-05-01"}).json()["cycle"]["id"]
    r = c.put(f"/api/athletes/{user.id}/cycles/{cid}", json={"label": "XC 2026", "start_date": "2026-05-01", "end_date": "2026-11-20"})
    assert r.json()["cycle"]["end_date"] == "2026-11-20"
    assert c.put(f"/api/athletes/{user.id}/cycles/{cid}", json={"label": "x", "start_date": "2026-05-01", "end_date": "2026-01-01"}).status_code == 400


def _activity(day, km, minutes, hr=150, kind="running", effect="AEROBIC_BASE"):
    return {"type": kind, "start_local": f"{day.isoformat()}T07:00:00", "distance_m": km * 1000,
            "moving_s": minutes * 60, "duration_s": minutes * 60 + 30, "average_hr": hr, "training_effect": effect}


def test_sync_from_watch_and_weeks(make_user, client_for, db, monkeypatch):
    today = dt.date(2026, 12, 21)
    monkeypatch.setattr(training, "today", lambda: today)
    monkeypatch.setattr(training, "HISTORY_START", dt.date(2026, 9, 1))
    user = make_user("a@example.com")
    client_for(user).post(f"/api/athletes/{user.id}/sessions", json=session_body(date="2026-11-18"))
    calls = []

    def fetch(start, end):
        calls.append((start, end))
        out = []
        day = start
        while day <= end:
            off = dt.date(2026, 12, 7) <= day <= dt.date(2026, 12, 13) or day.weekday() == 6
            if not off:
                # workouts on Tuesdays and Fridays, none after the break (easy running only since)
                hard = day.weekday() in (1, 4) and day < dt.date(2026, 12, 7)
                out.append(_activity(day, 10, 50, effect="LACTATE_THRESHOLD" if hard else "AEROBIC_BASE"))
                out.append({"type": "cycling", "start_local": f"{day.isoformat()}T18:00:00", "distance_m": 30000, "moving_s": 3600})
            day += dt.timedelta(days=1)
        return out

    training.sync(db, user.id, fetch, pause=lambda: None)
    assert calls[0][0] == dt.date(2026, 9, 1) and len(calls) == 4  # month by month
    days = {d.date: d for d in db.scalars(select(TrainingDay).where(TrainingDay.athlete_id == user.id))}
    assert days[dt.date(2026, 12, 1)].run_km == 10 and days[dt.date(2026, 12, 8)].runs == 0
    assert days[dt.date(2026, 11, 18)].easy_m == 0  # lactate session day: not an easy run
    found = db.scalars(select(TrainingPhase).where(TrainingPhase.source == "garmin")).all()
    # the Sunday before is a rest day too, so the break starts there
    assert any(p.kind == "break" and (p.start_date, p.end_date) == (dt.date(2026, 12, 6), dt.date(2026, 12, 13)) for p in found)
    assert any(p.kind == "easy" and p.start_date == dt.date(2026, 12, 14) and p.end_date is None for p in found)
    # later syncs only fetch the last two weeks
    training.sync(db, user.id, fetch, pause=lambda: None)
    assert calls[-1] == (today - dt.timedelta(days=14), today)

    c = client_for(user)
    weeks = c.get(f"/api/athletes/{user.id}/training").json()["weeks"]
    week = next(w for w in weeks if w["week_start"] == "2026-11-30")
    assert week["km"] == 60 and week["runs"] == 6 and week["workouts"] == 2 and week["efficiency"] == round(10000 / (150 * 50), 2)
    # watch-found phases can't be edited, only overridden by an own entry
    pid = db.scalars(select(TrainingPhase.id).where(TrainingPhase.source == "garmin")).first()  # renewed on each sync
    assert c.delete(f"/api/athletes/{user.id}/phases/{pid}").status_code == 400
    _done_run(db, user.id)
    corr = c.get(f"/api/athletes/{user.id}/analysis").json()["correction"]
    assert corr["basis"] == "watch" and corr["median_s"] > 0 and corr["since"] == "2026-11-18"
    # an own entry replaces the overlapping one from the watch
    c.post(f"/api/athletes/{user.id}/phases", json={"kind": "break", "start_date": "2026-12-07", "end_date": "2026-12-13", "note": "flu"})
    phases = c.get(f"/api/athletes/{user.id}/analysis").json()["correction"]["phases"]
    assert [(p["start_date"], p["source"]) for p in phases if p["kind"] == "break"] == [("2026-12-07", "manual")]


def test_stale_watch_data_is_not_a_break(make_user, client_for, db, monkeypatch):
    monkeypatch.setattr(training, "today", lambda: dt.date(2026, 12, 21))
    user = make_user("a@example.com")
    client_for(user).post(f"/api/athletes/{user.id}/sessions", json=session_body(date="2026-11-18"))
    for i in range(80):  # running every day, but the data stop on 30 Nov (connection broken)
        db.add(TrainingDay(athlete_id=user.id, date=dt.date(2026, 9, 11) + dt.timedelta(days=i), run_km=10, run_min=50, runs=1))
    db.commit()
    training.refresh_detected_phases(db, user.id)
    db.commit()
    _done_run(db, user.id)
    corr = client_for(user).get(f"/api/athletes/{user.id}/analysis").json()["correction"]
    assert corr["basis"] == "phases" and corr["median_s"] == 0
