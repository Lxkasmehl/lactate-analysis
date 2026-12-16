import datetime as dt

import pytest
from fastapi.testclient import TestClient

from lactate_api.app import create_app
from lactate_api.cli import migrate
from lactate_api.db import get_sessionmaker
from lactate_api.models import CoachLink, User
from lactate_api.security import hash_password
from lactate_api.settings import Settings

PASSWORD = "correct horse battery"


@pytest.fixture
def settings(tmp_path):
    url = f"sqlite:///{tmp_path / 'test.db'}"
    migrate(url)
    return Settings(database_url=url, domain="localhost", secure_cookies=False, smtp_url="memory://",
                    mail_from="app@example.com", operator_name="Op", operator_address="Street 1|12345 Town",
                    operator_email="op@example.com", registration_enabled=True)


@pytest.fixture
def outbox():
    from lactate_api import mail
    mail.outbox.clear()
    return mail.outbox


@pytest.fixture
def db(settings):
    with get_sessionmaker(settings.database_url)() as session:
        yield session


@pytest.fixture
def make_user(db):
    def _make(email, consent=True):
        user = User(email=email, display_name=email.split("@")[0], password_hash=hash_password(PASSWORD),
                    email_verified_at=dt.datetime.now(dt.timezone.utc),
                    health_data_consent_at=dt.datetime.now(dt.timezone.utc) if consent else None)
        db.add(user)
        db.commit()
        return user
    return _make


@pytest.fixture
def link(db):
    def _link(coach, athlete, status="active"):
        db.add(CoachLink(coach_id=coach.id, athlete_id=athlete.id, status=status))
        db.commit()
    return _link


@pytest.fixture
def client_for(settings):
    def _client(user=None):
        client = TestClient(create_app(settings))
        if user is not None:
            r = client.post("/api/auth/login", json={"email": user.email, "password": PASSWORD})
            assert r.status_code == 200, r.text
        return client
    return _client


def session_body(date="2026-12-01", period="AM", after_rep=3, **extra):
    body = {
        "date": date, "period": period, "workout_type": "Long Reps", "surface": "Track", "shoe": "Racer",
        "reps": [{"number": n, "distance_m": 1000, "duration_s": 200 + n, "rest_s": 60, "rest_type": "stand"}
                 for n in (1, 2, 3)],
        "measurements": [{"after_rep": after_rep, "mmol": 2.0}],
    }
    body.update(extra)
    return body
