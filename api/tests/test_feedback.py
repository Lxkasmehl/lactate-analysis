import dataclasses

from lactate_api import feedback
from lactate_api.models import Feedback


def _body(**extra):
    body = {"category": "results", "message": "My 2.0 pace looks too fast\nsecond line", "expected": "Lab test said 3:50/km",
            "page": "/athletes/0123abcd-0000-4000-8000-000000000000/insights", "panel": "Fitness trend",
            "client": {"width": 390, "height": 844, "touch": True, "theme": "dark", "browser": "Mobile Safari"}}
    body.update(extra)
    return body


def test_feedback_is_stored_and_exported(client_for, make_user, db):
    user = make_user("ann@example.com")
    client = client_for(user)
    assert client.post("/api/feedback", json=_body()).json() == {"ok": True}
    item = db.query(Feedback).one()
    assert item.user_id == user.id and item.category == "results" and item.sent_at is None
    assert client.get("/api/auth/export").json()["feedback"][0]["message"].startswith("My 2.0 pace")


def test_feedback_needs_sign_in_and_valid_category(client_for, make_user):
    assert client_for().post("/api/feedback", json=_body()).status_code == 401
    client = client_for(make_user("ann@example.com"))
    assert client.post("/api/feedback", json=_body(category="spam")).status_code == 422
    assert client.post("/api/feedback", json=_body(message="")).status_code == 422


def test_feedback_rate_limit(client_for, make_user, monkeypatch):
    monkeypatch.setattr(feedback, "PER_DAY", 2)
    client = client_for(make_user("ann@example.com"))
    assert client.post("/api/feedback", json=_body()).status_code == 200
    assert client.post("/api/feedback", json=_body()).status_code == 200
    assert client.post("/api/feedback", json=_body()).status_code == 429


def test_feedback_goes_away_with_the_account(client_for, make_user, db):
    from conftest import PASSWORD
    user = make_user("ann@example.com")
    client = client_for(user)
    client.post("/api/feedback", json=_body())
    assert client.post("/api/auth/delete-account", json={"password": PASSWORD}).status_code == 200
    db.expire_all()
    assert db.query(Feedback).count() == 0


def test_render_keeps_identity_out_unless_reply_allowed(client_for, make_user, db):
    user = make_user("ann@example.com")
    client = client_for(user)
    client.post("/api/feedback", json=_body())
    client.post("/api/feedback", json=_body(contact_ok=True))
    quiet, reply = sorted(db.query(Feedback).all(), key=lambda f: f.contact_ok)
    title, body = feedback.render(db, quiet)
    assert title == "My 2.0 pace looks too fast"
    assert "ann@example.com" not in body and user.id not in body and user.id[:8] in body
    assert "/athletes/0123abcd/insights" in body and "390×844 px, touch, dark mode" in body
    assert "ann@example.com" in feedback.render(db, reply)[1]


def test_delivery_to_github(settings, client_for, make_user, db, monkeypatch):
    calls = []

    def fake(settings, query, variables):
        calls.append(variables)
        if "repositoryOwner" in query:
            return {"repositoryOwner": {"projectV2": {"id": "P1", "fields": {"nodes": [
                {}, {"id": "F0", "name": "Title", "dataType": "TITLE"},
                {"id": "F1", "name": "Category", "options": [{"id": "O1", "name": "Results don't fit"}]},
                {"id": "F2", "name": "Status", "options": [{"id": "S1", "name": "New"}, {"id": "S2", "name": "Done"}]},
                {"id": "F3", "name": "Where", "dataType": "TEXT"},
                {"id": "F4", "name": "Device", "options": [{"id": "D1", "name": "Phone"}, {"id": "D2", "name": "Desktop"}]}]}}}}
        if "addProjectV2DraftIssue" in query:
            return {"addProjectV2DraftIssue": {"projectItem": {"id": "I1"}}}
        return {"updateProjectV2ItemFieldValue": {"projectItem": {"id": "I1"}}}

    monkeypatch.setattr(feedback, "_graphql", fake)
    feedback._project_cache.clear()
    configured = dataclasses.replace(settings, github_token="t", feedback_project="someone/3")
    client = client_for(make_user("ann@example.com"))
    client.app.state.settings = configured
    assert client.post("/api/feedback", json=_body()).status_code == 200
    db.expire_all()
    item = db.query(Feedback).one()
    assert item.github_item_id == "I1" and item.sent_at is not None
    assert calls[0] == {"owner": "someone", "number": 3}
    set_values = {c["field"]: c["value"] for c in calls if "field" in c}
    assert set_values == {"F1": {"singleSelectOptionId": "O1"}, "F2": {"singleSelectOptionId": "S1"},
                          "F3": {"text": "Insights (coach view) · Fitness trend"}, "F4": {"singleSelectOptionId": "D1"}}


def test_failed_delivery_is_retried(settings, client_for, make_user, db, monkeypatch):
    def broken(*_):
        raise RuntimeError("GitHub is down")

    monkeypatch.setattr(feedback, "_graphql", broken)
    feedback._project_cache.clear()
    configured = dataclasses.replace(settings, github_token="t", feedback_project="someone/3")
    client = client_for(make_user("ann@example.com"))
    client.app.state.settings = configured
    client.post("/api/feedback", json=_body())
    db.expire_all()
    item = db.query(Feedback).one()
    assert item.sent_at is None and item.attempts == 1 and "down" in item.last_error

    monkeypatch.setattr(feedback, "_graphql", lambda s, q, v: {"repositoryOwner": {"projectV2": {"id": "P1", "fields": {"nodes": []}}}}
                        if "repositoryOwner" in q else {"addProjectV2DraftIssue": {"projectItem": {"id": "I2"}}})
    assert feedback.deliver_pending(configured) == 1
    db.expire_all()
    assert db.query(Feedback).one().github_item_id == "I2"


def test_account_deletion_removes_github_copies(settings, client_for, make_user, db, monkeypatch):
    from conftest import PASSWORD
    calls = []

    def fake(settings, query, variables):
        calls.append(query)
        if "repositoryOwner" in query:
            return {"repositoryOwner": {"projectV2": {"id": "P1", "fields": {"nodes": []}}}}
        if "addProjectV2DraftIssue" in query:
            return {"addProjectV2DraftIssue": {"projectItem": {"id": "I9"}}}
        return {"deleteProjectV2Item": {"deletedItemId": variables["item"]}}

    monkeypatch.setattr(feedback, "_graphql", fake)
    feedback._project_cache.clear()
    client = client_for(make_user("ann@example.com"))
    client.app.state.settings = dataclasses.replace(settings, github_token="t", feedback_project="someone/3")
    client.post("/api/feedback", json=_body())
    assert client.post("/api/auth/delete-account", json={"password": PASSWORD}).status_code == 200
    assert "deleteProjectV2Item" in calls[-1]


def test_feedback_button_for_everyone_but_skipped(settings, client_for, make_user):
    client = client_for(make_user("ann@example.com"))
    assert client.get("/api/feedback").json() == {"enabled": True}
    assert client_for(make_user("op@example.com")).get("/api/feedback").json() == {"enabled": True}
    me = make_user("me@example.com")
    c = client_for(me)
    c.app.state.settings = dataclasses.replace(settings, feedback_skip=" Me@example.com, x@example.com")
    assert c.get("/api/feedback").json() == {"enabled": False}


def test_where_names_the_page():
    assert feedback._where("/") == "Overview"
    assert feedback._where("/sessions/0123abcd-0000-4000-8000-000000000000") == "Sessions"
    assert feedback._where("/athletes/0123abcd-0000-4000-8000-000000000000/planner") == "Planner (coach view)"
    assert feedback._where("/insights/curve") == "Insights / curve"
