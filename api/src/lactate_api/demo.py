"""Demo athletes for trying out the coach views: synthetic but plausible sessions, kept by a coach.

    lactate-admin demo-athletes --coach coach@example.com [--count 6]
    lactate-admin demo-athletes --coach coach@example.com --remove

Each demo athlete has its own fitness (pace at 2 mmol/L), lactate curve and trend over the last 14 weeks;
sessions are typical threshold workouts with lactate after a middle and the last rep. Fits are queued."""
from __future__ import annotations

import datetime as dt
import math
import random
import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import CoachLink, User
from .routes_coach import MANAGED_DOMAIN
from .schemas import SessionIn
from .service import apply_session, enqueue_fit

PREFIX = "Demo "
# name, pace at 2 mmol/L now (s/km), s/km from 2 to 3 mmol/L, baseline mmol/L, improvement s/km per week, heart rate
PROFILES = [
    ("Demo Anna", 206, 9.0, 1.0, 0.8, 158),
    ("Demo Ben", 212, 11.0, 1.2, 0.4, None),
    ("Demo Clara", 219, 8.0, 0.9, 1.2, 164),
    ("Demo David", 222, 12.0, 1.1, 0.2, None),
    ("Demo Emma", 234, 10.0, 1.0, 1.0, 171),
    ("Demo Felix", 249, 13.0, 1.3, 0.6, 166),
    ("Demo Greta", 215, 10.0, 1.0, 0.9, None),
    ("Demo Hannes", 238, 9.5, 1.1, 0.3, 160),
]
WORKOUTS = [  # (reps, distance m, rest s, target lactate)
    (5, 1000, 60, 2.2), (4, 1600, 60, 2.4), (3, 3000, 90, 2.0), (6, 1000, 45, 2.8), (8, 400, 30, 3.2), (4, 2000, 60, 2.2),
]


def _lactate(pace: float, fitness: float, steep: float, base: float, rep: int) -> float:
    """Lactate at a pace for an athlete whose pace at 2 mmol/L is `fitness`, rising a little over the session."""
    return (base + (2.0 - base) * math.exp(steep * (fitness - pace))) * (1 + 0.025 * (rep - 1))


def sessions_for(profile: tuple, today: dt.date, rng: random.Random) -> list[SessionIn]:
    _, now, s23, base, per_week, hr_at_2 = profile
    steep = math.log((3.0 - base) / (2.0 - base)) / s23
    out = []
    weeks = 14
    for week in range(weeks):
        for day in rng.sample([1, 3, 5], k=rng.choice([1, 2])):
            date = today - dt.timedelta(days=(weeks - week) * 7 - day)
            if date > today:
                continue
            fitness = now + per_week * (weeks - week) + rng.gauss(0, 2.0)  # slower in the past
            n, dist, rest, target = rng.choice(WORKOUTS)
            target += rng.gauss(0, 0.25)
            pace_target = fitness - math.log(max((target - base) / (2.0 - base), 0.05)) / steep
            surface = rng.choice(["Track", "Track", "Track", "Road"])
            temp = round(rng.uniform(2, 18))
            reps, measurements = [], []
            for i in range(1, n + 1):
                pace = pace_target + rng.gauss(0, 1.5) + (1.5 if i == 1 else 0)
                rep = {"number": i, "distance_m": dist, "duration_s": round(pace * dist / 1000, 1), "rest_s": rest,
                       "rest_type": "Stand"}
                lac = _lactate(pace, fitness, steep, base, i)
                if hr_at_2:
                    rep["heart_rate"] = round(hr_at_2 + 9 * math.log(lac / 2.0) + rng.gauss(0, 2))
                reps.append(rep)
                if i in (max(2, n // 2), n):
                    measurements.append({"after_rep": i, "mmol": round(max(0.6, lac + rng.gauss(0, 0.15)), 1)})
            out.append(SessionIn(date=date, period="AM", surface=surface, temperature_c=temp, shoe="Trainer",
                                 reps=reps, measurements=measurements))
    return out


def create(db: Session, coach: User, count: int, seed: int = 7) -> list[str]:
    rng = random.Random(seed)
    today = dt.date.today()
    names = []
    for profile in PROFILES[:count]:
        athlete_id = str(uuid.uuid4())
        now = dt.datetime.now(dt.timezone.utc)
        athlete = User(id=athlete_id, email=f"managed-{athlete_id}@{MANAGED_DOMAIN}", display_name=profile[0],
                       health_data_consent_at=now, managed_by_id=coach.id)
        db.add(athlete)
        db.flush()
        db.add(CoachLink(coach_id=coach.id, athlete_id=athlete_id, status="active", accepted_at=now))
        for s in sessions_for(profile, today, rng):
            apply_session(db, athlete_id, s, source="demo")
        enqueue_fit(db, athlete_id)
        names.append(profile[0])
    db.commit()
    return names


def remove(db: Session, coach: User) -> int:
    demos = db.scalars(select(User).where(User.managed_by_id == coach.id, User.display_name.startswith(PREFIX))).all()
    for u in demos:
        db.delete(u)
    db.commit()
    return len(demos)
