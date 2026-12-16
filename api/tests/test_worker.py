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
