"""Request/response bodies for training data."""
from __future__ import annotations

import datetime as dt

from pydantic import BaseModel, Field, field_validator, model_validator

REST_TYPES = ("Stand", "Jog", "Float")


class RepIn(BaseModel):
    number: int = Field(ge=1, le=200)
    distance_m: float | None = Field(default=None, gt=0, le=100_000)
    duration_s: float | None = Field(default=None, gt=0, le=36_000)
    rest_s: float | None = Field(default=None, ge=0, le=7_200)
    rest_type: str | None = None
    heart_rate: float | None = Field(default=None, ge=30, le=250)
    incline_pct: float | None = Field(default=None, ge=-30, le=30)
    surface: str | None = Field(default=None, max_length=40)

    @field_validator("rest_type")
    @classmethod
    def _rest_type(cls, v: str | None) -> str | None:
        if v in (None, ""):
            return None
        match = next((t for t in REST_TYPES if t.lower() == v.strip().lower()), None)
        if match is None:
            raise ValueError(f"rest type must be one of {', '.join(REST_TYPES)}")
        return match


class MeasurementIn(BaseModel):
    after_rep: int = Field(ge=1, le=200)
    mmol: float = Field(gt=0, le=30)
    workout_type: str | None = Field(default=None, max_length=60)
    prev_avg_pace_s: float | None = Field(default=None, gt=60, le=1200)
    prev_fastest_pace_s: float | None = Field(default=None, gt=60, le=1200)
    prev_slowest_pace_s: float | None = Field(default=None, gt=60, le=1200)


class SessionIn(BaseModel):
    date: dt.date
    period: str = Field(default="AM", pattern="^(AM|PM)$")
    workout_type: str | None = Field(default=None, max_length=60)  # older data and the bot; "Race" sets is_race
    is_race: bool = False
    earlier_hard_session: bool | None = None
    surface: str | None = Field(default=None, max_length=40)
    temperature_c: float | None = Field(default=None, ge=-40, le=55)
    humidity_pct: float | None = Field(default=None, ge=0, le=100)
    shoe: str | None = Field(default=None, max_length=100)
    strava_activity_id: str | None = Field(default=None, max_length=40, pattern=r"^\d*$")
    notes: str = Field(default="", max_length=5000)
    reps: list[RepIn] = Field(default_factory=list, max_length=200)
    measurements: list[MeasurementIn] = Field(min_length=1, max_length=50)

    @model_validator(mode="after")
    def _consistent(self) -> SessionIn:
        numbers = [r.number for r in self.reps]
        if len(numbers) != len(set(numbers)):
            raise ValueError("each rep number may appear only once")
        after = [m.after_rep for m in self.measurements]
        if len(after) != len(set(after)):
            raise ValueError("only one lactate value per rep")
        reps = {r.number: r for r in self.reps}
        for m in self.measurements:
            rep = reps.get(m.after_rep)
            if rep is None or rep.distance_m is None or rep.duration_s is None:
                raise ValueError(f"rep {m.after_rep} needs a distance and a time, since lactate was measured after it")
        if self.date > dt.date.today() + dt.timedelta(days=1):
            raise ValueError("the date is in the future")
        return self
