"""Database tables.

Training data is stored as whole workouts: a session has its reps (every rep
that was run, as far as known) and its lactate measurements ("after rep n").
Older data imported from a spreadsheet only knows the measured reps; for those
the measurement keeps the spreadsheet's summary of the reps before it
(prev_*_pace_s). When all reps before a measurement are stored, that summary is
computed from the reps instead.
"""
from __future__ import annotations

import datetime as dt
import uuid

from sqlalchemy import false as sa_false
from sqlalchemy import (JSON, Boolean, Date, DateTime, Float, ForeignKey, Integer, LargeBinary, String, Text,
                        UniqueConstraint, func)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


class TimestampMixin:
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now, server_default=func.now())


# ---------- accounts ----------

class User(TimestampMixin, Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)  # stored lower-case
    password_hash: Mapped[str | None] = mapped_column(String(200))
    display_name: Mapped[str] = mapped_column(String(100), default="")
    units: Mapped[str] = mapped_column(String(2), default="km")  # "km" or "mi"
    email_verified_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    # Explicit consent to processing health data (GDPR Art. 9), required before storing training data
    health_data_consent_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False)
    # Athlete profile a coach keeps for someone without an account: no password, a placeholder address under .invalid
    # (never receives mail), deleted with the coach's account. The coach confirmed the athlete's consent.
    managed_by_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)


class AuthSession(TimestampMixin, Base):
    """Login session; only the SHA-256 of the cookie token is stored."""
    __tablename__ = "auth_sessions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    last_seen_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now)
    user_agent: Mapped[str] = mapped_column(String(300), default="")


class Passkey(TimestampMixin, Base):
    __tablename__ = "passkeys"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    credential_id: Mapped[bytes] = mapped_column(LargeBinary, unique=True)
    public_key: Mapped[bytes] = mapped_column(LargeBinary)
    sign_count: Mapped[int] = mapped_column(Integer, default=0)
    name: Mapped[str] = mapped_column(String(60), default="Passkey")
    rp_id: Mapped[str] = mapped_column(String(253))
    last_used_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class AuthChallenge(Base):
    """Pending WebAuthn challenge (kept in the database so several API
    processes can share it)."""
    __tablename__ = "auth_challenges"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    kind: Mapped[str] = mapped_column(String(20))  # "register" or "login"
    challenge: Mapped[bytes] = mapped_column(LargeBinary)
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))


class LoginAttempt(Base):
    """Failed logins, for rate limiting."""
    __tablename__ = "login_attempts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    ip: Mapped[str] = mapped_column(String(64), index=True)
    at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)


class EmailToken(TimestampMixin, Base):
    """Single-use link sent by e-mail: confirm the address or reset the password. Only the hash is stored."""
    __tablename__ = "email_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # verify, reset
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class CoachInvite(TimestampMixin, Base):
    """Link an athlete gives to a coach; opening it (signed in) makes that user the athlete's coach.
    Single use; the athlete created it, so that is the athlete's consent."""
    __tablename__ = "coach_invites"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    athlete_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))
    used_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


class CoachLink(TimestampMixin, Base):
    """A coach may see an athlete's data once the athlete accepted."""
    __tablename__ = "coach_links"
    __table_args__ = (UniqueConstraint("coach_id", "athlete_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    coach_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    athlete_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="pending")  # pending (coach asked), active
    accepted_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))


# ---------- training data ----------

class TrainingPhase(TimestampMixin, Base):
    """A break or a stretch of easy running only (no workouts). Entered by the athlete (manual) or found in watch data (garmin);
    the athlete's own entries win where they overlap."""
    __tablename__ = "training_phases"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    athlete_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # break, easy
    start_date: Mapped[dt.date] = mapped_column(Date)
    end_date: Mapped[dt.date | None] = mapped_column(Date)  # None = still going
    note: Mapped[str] = mapped_column(String(300), default="")
    source: Mapped[str] = mapped_column(String(20), default="manual")  # manual, garmin


class TrainingDay(Base):
    """Running per day from the watch (only where a watch connection exists): volume and the raw sums for the
    efficiency of easy runs (meters per heartbeat)."""
    __tablename__ = "training_days"
    __table_args__ = (UniqueConstraint("athlete_id", "date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    athlete_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    date: Mapped[dt.date] = mapped_column(Date)
    run_km: Mapped[float] = mapped_column(Float, default=0.0)
    run_min: Mapped[float] = mapped_column(Float, default=0.0)
    runs: Mapped[int] = mapped_column(Integer, default=0)
    easy_m: Mapped[float] = mapped_column(Float, default=0.0)
    easy_beats: Mapped[float] = mapped_column(Float, default=0.0)
    workouts: Mapped[int] = mapped_column(Integer, default=0)  # runs the watch rated as a workout
    rated: Mapped[int] = mapped_column(Integer, default=0)     # runs the watch rated at all


class Shoe(TimestampMixin, Base):
    __tablename__ = "shoes"
    __table_args__ = (UniqueConstraint("athlete_id", "name"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    athlete_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100))
    strava_gear_id: Mapped[str | None] = mapped_column(String(40))
    retired: Mapped[bool] = mapped_column(Boolean, default=False)


class Cycle(TimestampMixin, Base):
    """Training cycle (season block) for shading and per-cycle comparison."""
    __tablename__ = "cycles"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    athlete_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    label: Mapped[str] = mapped_column(String(100))
    start_date: Mapped[dt.date] = mapped_column(Date)
    end_date: Mapped[dt.date | None] = mapped_column(Date)  # None = still running


class TrainingSession(TimestampMixin, Base):
    __tablename__ = "training_sessions"
    # The analysis treats date + AM/PM as one session.
    __table_args__ = (UniqueConstraint("athlete_id", "date", "period"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    athlete_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    date: Mapped[dt.date] = mapped_column(Date, index=True)
    period: Mapped[str] = mapped_column(String(2), default="AM")  # AM / PM
    workout_type: Mapped[str | None] = mapped_column(String(60))  # only older data; the app names sessions by their reps
    # All-out (race, time trial): left out of the model.
    is_race: Mapped[bool] = mapped_column(Boolean, default=False, server_default=sa_false())
    # Hard session earlier the same day: None = from the logged sessions, else what the athlete said.
    earlier_hard_session: Mapped[bool | None] = mapped_column(Boolean)
    surface: Mapped[str | None] = mapped_column(String(40))  # "Indoor Track" etc. marks indoor sessions
    temperature_c: Mapped[float | None] = mapped_column(Float)
    humidity_pct: Mapped[float | None] = mapped_column(Float)
    shoe_id: Mapped[str | None] = mapped_column(ForeignKey("shoes.id", ondelete="SET NULL"))
    strava_activity_id: Mapped[str | None] = mapped_column(String(40), index=True)
    notes: Mapped[str] = mapped_column(Text, default="")
    source: Mapped[str] = mapped_column(String(20), default="web")  # web, bot, import
    updated_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now, onupdate=_now)

    reps: Mapped[list[Rep]] = relationship(back_populates="session", cascade="all, delete-orphan",
                                           order_by="Rep.number")
    measurements: Mapped[list[LactateMeasurement]] = relationship(
        back_populates="session", cascade="all, delete-orphan", order_by="LactateMeasurement.after_rep")
    shoe: Mapped[Shoe | None] = relationship()


class Rep(Base):
    __tablename__ = "reps"
    __table_args__ = (UniqueConstraint("session_id", "number"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("training_sessions.id", ondelete="CASCADE"), index=True)
    number: Mapped[int] = mapped_column(Integer)  # position in the whole workout, from 1
    distance_m: Mapped[float | None] = mapped_column(Float)
    duration_s: Mapped[float | None] = mapped_column(Float)
    rest_s: Mapped[float | None] = mapped_column(Float)  # rest after this rep
    rest_type: Mapped[str | None] = mapped_column(String(10))  # Stand, Jog, Float
    heart_rate: Mapped[float | None] = mapped_column(Float)
    incline_pct: Mapped[float | None] = mapped_column(Float)
    surface: Mapped[str | None] = mapped_column(String(40))  # only if different from the session

    session: Mapped[TrainingSession] = relationship(back_populates="reps")


class LactateMeasurement(Base):
    __tablename__ = "lactate_measurements"
    __table_args__ = (UniqueConstraint("session_id", "after_rep"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    session_id: Mapped[str] = mapped_column(ForeignKey("training_sessions.id", ondelete="CASCADE"), index=True)
    after_rep: Mapped[int] = mapped_column(Integer)
    mmol: Mapped[float] = mapped_column(Float)
    # Short/Long/Mixed Reps for the reps up to this measurement, if it differs from the session
    workout_type: Mapped[str | None] = mapped_column(String(60))
    # Summary of the reps before this one when they are not all stored (imported data)
    prev_avg_pace_s: Mapped[float | None] = mapped_column(Float)
    prev_fastest_pace_s: Mapped[float | None] = mapped_column(Float)
    prev_slowest_pace_s: Mapped[float | None] = mapped_column(Float)

    session: Mapped[TrainingSession] = relationship(back_populates="measurements")


# ---------- analysis ----------

class ModelRun(TimestampMixin, Base):
    """A model fit for one athlete; doubles as the worker's job queue.
    The newest finished run is what the app shows."""
    __tablename__ = "model_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    athlete_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    status: Mapped[str] = mapped_column(String(20), default="queued", index=True)  # queued, running, done, failed
    input_hash: Mapped[str] = mapped_column(String(64), default="")
    started_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    heartbeat_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    error: Mapped[str] = mapped_column(Text, default="")
    summary: Mapped[dict | None] = mapped_column(JSON)


class ResearchSession(Base):
    """A session donated for research when its owner deleted the account (opt-in).
    Not linked to any account: no name, e-mail, exact date, notes or Strava ID; only the month
    and the order within the donor's sessions. donor_id is random, only groups one donor's sessions."""
    __tablename__ = "research_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    donor_id: Mapped[str] = mapped_column(String(36), index=True)
    sequence: Mapped[int] = mapped_column(Integer)
    month: Mapped[str] = mapped_column(String(7))  # YYYY-MM
    data: Mapped[dict] = mapped_column(JSON)



# ---------- feedback ----------

class Feedback(TimestampMixin, Base):
    """Feedback from the app's feedback button. Kept here (and in the data export); a copy goes to a private
    GitHub project board as a draft item when LACTATE_GITHUB_TOKEN and LACTATE_FEEDBACK_PROJECT are set.
    The copy names the user only by a short id, plus name and e-mail if they allowed a reply."""
    __tablename__ = "feedback"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    category: Mapped[str] = mapped_column(String(20))
    message: Mapped[str] = mapped_column(Text)
    expected: Mapped[str] = mapped_column(Text, default="")  # what the user expected instead (results, science)
    page: Mapped[str] = mapped_column(String(300), default="")
    panel: Mapped[str] = mapped_column(String(200), default="")
    client: Mapped[dict | None] = mapped_column(JSON)  # screen size, touch, theme, browser
    contact_ok: Mapped[bool] = mapped_column(Boolean, default=False)
    github_item_id: Mapped[str | None] = mapped_column(String(100))
    sent_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), index=True)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    last_error: Mapped[str] = mapped_column(Text, default="")


# ---------- usage statistics ----------

class UsageEvent(Base):
    """A page view (kind "view", sent by the browser) or a successful change through the API (kind "action").
    No IP address or user agent is stored: `visitor` is a hash of both with a salt that is replaced every day,
    so one visitor can be counted within a day but not followed across days. Signed-in events carry the account
    (deleted with it). Kept for a year (analytics.RETENTION)."""
    __tablename__ = "usage_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), default=_now, index=True)
    kind: Mapped[str] = mapped_column(String(10))  # view, action
    name: Mapped[str] = mapped_column(String(200))  # page path with ids replaced, or "POST /api/..." route
    user_id: Mapped[str | None] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    visitor: Mapped[str] = mapped_column(String(16), default="", index=True)
    scope: Mapped[str] = mapped_column(String(10), default="")  # own, coach (someone else's data), "" (no athlete)
    referrer: Mapped[str] = mapped_column(String(200), default="")  # host only, other sites only
    device: Mapped[str] = mapped_column(String(10), default="")  # phone, tablet, desktop
    browser: Mapped[str] = mapped_column(String(20), default="")
    os: Mapped[str] = mapped_column(String(20), default="")
    lang: Mapped[str] = mapped_column(String(10), default="")
    tz: Mapped[str] = mapped_column(String(50), default="")
    # Looked up from the IP address at the time of the request (geo.py); the address itself is not stored.
    country: Mapped[str] = mapped_column(String(2), default="")
    city: Mapped[str] = mapped_column(String(80), default="")
    lat: Mapped[float | None] = mapped_column(Float)  # the city's coordinates, not the visitor's
    lon: Mapped[float | None] = mapped_column(Float)
    props: Mapped[dict | None] = mapped_column(JSON)


class UsageDaily(Base):
    """Daily totals of events older than analytics.RETENTION (the events themselves are deleted), so long-term
    charts keep their history. No account or visitor in here."""
    __tablename__ = "usage_daily"

    day: Mapped[dt.date] = mapped_column(Date, primary_key=True)
    kind: Mapped[str] = mapped_column(String(10), primary_key=True)
    name: Mapped[str] = mapped_column(String(200), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0)
    visitors: Mapped[int] = mapped_column(Integer, default=0)
    accounts: Mapped[int] = mapped_column(Integer, default=0)


class ApiStat(Base):
    """Requests per day and API route: how many, how many failed, how long they took."""
    __tablename__ = "api_stats"

    day: Mapped[dt.date] = mapped_column(Date, primary_key=True)
    method: Mapped[str] = mapped_column(String(10), primary_key=True)
    route: Mapped[str] = mapped_column(String(200), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0)
    client_errors: Mapped[int] = mapped_column(Integer, default=0)  # 4xx
    server_errors: Mapped[int] = mapped_column(Integer, default=0)  # 5xx
    total_ms: Mapped[float] = mapped_column(Float, default=0.0)
    max_ms: Mapped[float] = mapped_column(Float, default=0.0)
    slow: Mapped[int] = mapped_column(Integer, default=0)  # took a second or more


class AnalyticsSalt(Base):
    """Today's salt for visitor hashes; older ones are deleted, which makes old hashes unlinkable."""
    __tablename__ = "analytics_salts"

    day: Mapped[dt.date] = mapped_column(Date, primary_key=True)
    salt: Mapped[str] = mapped_column(String(64))
