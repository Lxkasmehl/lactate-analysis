from conftest import session_body

from lactate_api import worker
from lactate_api.models import ModelRun


def test_worker_runs_and_reuses_identical_input(make_user, client_for, settings, db, monkeypatch):
    calls = []

    def fake_analyze(records, cycles):
        calls.append(len(records))
        return {"headline": f"{len(records)} sessions"}

    monkeypatch.setattr(worker, "analyze", fake_analyze)
    user = make_user("a@example.com")
    client = client_for(user)
    client.post(f"/api/athletes/{user.id}/sessions", json=session_body())
    assert client.get(f"/api/athletes/{user.id}/analysis").json()["pending"]["status"] == "queued"

    assert worker.run_once(settings.database_url) is True
    assert worker.run_once(settings.database_url) is False
    body = client.get(f"/api/athletes/{user.id}/analysis").json()
    assert body["summary"] == {"headline": "1 sessions"} and body["pending"] is None

    client.post(f"/api/athletes/{user.id}/analysis/refresh")
    worker.run_once(settings.database_url)
    assert calls == [1]  # same input: result reused, no second fit


def test_failed_fit_is_reported(make_user, client_for, settings, monkeypatch):
    def broken(records, cycles):
        raise ValueError("model exploded")

    monkeypatch.setattr(worker, "analyze", broken)
    user = make_user("a@example.com")
    client = client_for(user)
    client.post(f"/api/athletes/{user.id}/sessions", json=session_body())
    worker.run_once(settings.database_url)
    body = client.get(f"/api/athletes/{user.id}/analysis").json()
    assert body["summary"] is None and body["failed"]["error"] == "model exploded"


def test_fit_eta_from_earlier_fits_and_queue(make_user, db):
    import datetime as dt

    from lactate_api.models import ModelRun
    from lactate_api.service import DEFAULT_FIT_SECONDS, fit_eta

    a, b = make_user("a@example.com"), make_user("b@example.com")
    now = dt.datetime.now(dt.timezone.utc)
    queued_b = ModelRun(athlete_id=b.id, status="queued", created_at=now)
    db.add(queued_b)
    db.commit()
    assert fit_eta(db, queued_b) == {"expectedSeconds": DEFAULT_FIT_SECONDS, "waitSeconds": 0, "ahead": 0}
    # a's earlier fits took about 300 s (a 5 s cache hit doesn't count); a's fit is running for 100 s, b waits
    for secs in (290, 300, 310, 5):
        db.add(ModelRun(athlete_id=a.id, status="done", started_at=now - dt.timedelta(hours=1),
                        finished_at=now - dt.timedelta(hours=1) + dt.timedelta(seconds=secs)))
    db.add(ModelRun(athlete_id=a.id, status="running", created_at=now - dt.timedelta(seconds=120),
                    started_at=now - dt.timedelta(seconds=100)))
    db.commit()
    eta = fit_eta(db, queued_b)
    assert eta["ahead"] == 1 and 195 <= eta["waitSeconds"] <= 205
    assert eta["expectedSeconds"] == 300  # b has no fits of its own: anyone's


def test_new_model_version_requeues(make_user, db):
    import datetime as dt
    from lactate_analysis.fitness_model import MODEL_VERSION
    from lactate_api.models import ModelRun
    from lactate_api.service import enqueue_outdated
    old, new = make_user("old@example.com"), make_user("new@example.com")
    now = dt.datetime.now(dt.timezone.utc)
    db.add(ModelRun(athlete_id=old.id, status="done", summary={"headline": "x"}, finished_at=now))
    db.add(ModelRun(athlete_id=new.id, status="done", summary={"headline": "x", "model_version": MODEL_VERSION}, finished_at=now))
    db.commit()
    assert enqueue_outdated(db) == 1
    db.commit()
    queued = db.query(ModelRun).filter_by(status="queued").all()
    assert [r.athlete_id for r in queued] == [old.id]
    assert enqueue_outdated(db) == 1 and db.query(ModelRun).filter_by(status="queued").count() == 1  # no duplicate


def test_restart_requeues_interrupted_fits(make_user, db, client_for):
    import datetime as dt
    from lactate_api.models import ModelRun
    from lactate_api.worker import requeue_interrupted
    user = make_user("a@example.com")
    now = dt.datetime.now(dt.timezone.utc)
    db.add(ModelRun(athlete_id=user.id, status="running", started_at=now, heartbeat_at=now))
    db.commit()
    assert requeue_interrupted(db) == 1
    statuses = sorted(r.status for r in db.query(ModelRun).filter_by(athlete_id=user.id))
    assert statuses == ["queued", "superseded"]
    body = client_for(user).get(f"/api/athletes/{user.id}/analysis").json()
    assert body["failed"] is None and body["pending"]["status"] == "queued"  # nothing shown as an error
