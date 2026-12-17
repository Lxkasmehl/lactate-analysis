"""Fitness lost (and regained) around a break, on top of the trend from lactate measurements.

Lactate data rarely see a break: athletes seldom measure in the weeks after one, and the trend is deliberately slow.
So the trend is carried forward and corrected by what happened since the last measurement before the break. Each day
is one of three states, and the deficit (fraction of threshold pace) moves toward that state's level:

- break (no running): toward a plateau with saturation, about 3 % after 2 weeks (Coyle et al. 1984; Mujika & Padilla
  2000, short-term detraining in trained runners);
- easy running only (no workouts): toward a small lasting deficit, slowly. Easy volume keeps the aerobic base but not
  the threshold sharpness (Hickson et al. 1985: intensity is what keeps it); after a break it brings back only part;
- normal training with workouts: back toward zero within a few workouts (half-life about a week).

Volume alone doesn't count: cutting volume while keeping workouts costs little. Levels and rates are priors with
wide uncertainty, so the result is a median with an 80 % range.
"""
from __future__ import annotations

import datetime as dt
import math
from dataclasses import dataclass

import numpy as np

N_DRAWS = 1000
BREAK, EASY, TRAIN = "break", "easy", "train"

# Priors (medians and log-scale spreads); see the module docstring for the sources.
LOSS_AFTER_14_DAYS = (0.03, 0.45)   # fraction of threshold pace after 14 days without running
PLATEAU = (0.10, 0.35)              # most that can be lost (long breaks level off)
EASY_LEVEL = (0.012, 0.5)           # where weeks of easy running only settle
EASY_HALF_LIFE_DAYS = (30.0, 0.5)   # how fast they get there
TRAIN_HALF_LIFE_DAYS = (7.0, 0.4)   # the way back with workouts


@dataclass
class Phase:
    kind: str  # "break" or "easy"
    start: dt.date
    end: dt.date | None  # None = still going
    source: str = "manual"
    note: str = ""

    def covers(self, day: dt.date) -> bool:
        return self.start <= day and (self.end is None or day <= self.end)


@dataclass
class Correction:
    since: dt.date
    until: dt.date
    median: float  # fraction of threshold pace (0.02 = 2 % slower)
    lo: float      # 80 % range
    hi: float
    daily_median: list[float]
    phases: list[Phase]


def _draws(rng: np.random.Generator, n: int) -> dict[str, np.ndarray]:
    def lognormal(median_sd):
        median, sd = median_sd
        return median * np.exp(rng.normal(0.0, sd, n))
    plateau = lognormal(PLATEAU)
    loss14 = np.minimum(lognormal(LOSS_AFTER_14_DAYS), plateau * 0.9)
    # During a break D(t) = plateau * (1 - exp(-t / tau)); tau from the loss after 14 days
    tau = -14.0 / np.log(1.0 - loss14 / plateau)
    easy = np.minimum(lognormal(EASY_LEVEL), loss14)
    return {"plateau": plateau, "break_step": 1.0 - np.exp(-1.0 / tau), "easy_level": easy,
            "easy_step": 1.0 - 0.5 ** (1.0 / lognormal(EASY_HALF_LIFE_DAYS)),
            "train_step": 1.0 - 0.5 ** (1.0 / lognormal(TRAIN_HALF_LIFE_DAYS))}


def day_states(since: dt.date, until: dt.date, phases: list[Phase], workout_days: set[dt.date] = frozenset()) -> list[str]:
    """State of each day after `since` up to `until`. Entered phases win over ones found in watch data; a logged
    workout (lactate session) is training unless the athlete marked a break."""
    out = []
    for i in range(1, (until - since).days + 1):
        day = since + dt.timedelta(days=i)
        found = sorted((p for p in phases if p.covers(day)), key=lambda p: p.source != "manual")
        if found and (found[0].kind == BREAK or day not in workout_days):
            out.append(BREAK if found[0].kind == BREAK else EASY)
        else:
            out.append(TRAIN)
    return out


def correction(since: dt.date, until: dt.date, phases: list[Phase], workout_days: set[dt.date] = frozenset(),
               seed: int = 0) -> Correction:
    """Deficit from `since` (a lactate measurement before the break, deficit 0) to `until`."""
    states = day_states(since, until, phases, workout_days)
    p = _draws(np.random.default_rng(seed), N_DRAWS)
    deficit = np.zeros(N_DRAWS)
    daily = []
    for state in states:
        if state == BREAK:
            deficit = deficit + (p["plateau"] - deficit) * p["break_step"]
        elif state == EASY:
            deficit = deficit + (p["easy_level"] - deficit) * p["easy_step"]
        else:
            deficit = deficit * (1.0 - p["train_step"])
        daily.append(float(np.median(deficit)))
    lo, med, hi = (np.quantile(deficit, q) for q in (0.1, 0.5, 0.9)) if states else (0.0, 0.0, 0.0)
    relevant = [ph for ph in phases if (ph.end is None or ph.end > since) and ph.start <= until]
    return Correction(since, until, float(med), float(lo), float(hi), daily, relevant)


def anchor(measurements: list[dt.date], phases: list[Phase], today: dt.date, lookback_days: int = 180,
           gap_days: int = 7) -> dt.date | None:
    """Where the correction starts: the last measurement before the most recent break or easy-only stretch (with the
    phases right before it that it continues), so the first workouts after it, measured or not, still count as the way
    back. Without a recent one: the last measurement."""
    if not measurements:
        return None
    last = max(measurements)
    started = sorted((p for p in phases if p.start <= today), key=lambda p: p.start)
    if not started:
        return last
    latest = started[-1]
    if latest.end is not None and latest.end < today - dt.timedelta(days=lookback_days):
        return last
    start = latest.start
    for p in reversed(started[:-1]):  # a break followed by easy running is one episode
        if (p.end or today) >= start - dt.timedelta(days=gap_days):
            start = min(start, p.start)
    before = [m for m in measurements if m < start]
    return max(before) if before else last


# ---------- phases from watch data ----------

MIN_BREAK_DAYS = 3        # days in a row without running
MERGE_GAP_DAYS = 7        # a few easy runs in the middle don't end a break ...
MERGE_GAP_MAX_KM = 60.0   # ... as long as they add up to less than this
MIN_EASY_DAYS = 21        # weeks without a workout, also without a break before


def detect_phases(run_km: dict[dt.date, float], run_minutes: dict[dt.date, float], today: dt.date,
                  workout_days: set[dt.date] | None = None, rated_days: set[dt.date] | None = None) -> list[Phase]:
    """Breaks (3+ days without running, merged across short gaps), and easy-only stretches: from the end of a break
    to the first workout, or 3+ weeks without one. Workouts are only known on days the watch rated (`rated_days`);
    where it didn't, training counts as normal. Days missing from the dicts count as no running."""
    if not run_minutes:
        return []
    first = min(run_minutes)
    days = [first + dt.timedelta(days=i) for i in range((today - first).days + 1)]
    off = [run_minutes.get(d, 0.0) <= 0 for d in days]

    breaks: list[list[int]] = []
    i = 0
    while i < len(days):
        if off[i]:
            j = i
            while j + 1 < len(days) and off[j + 1]:
                j += 1
            if j - i + 1 >= MIN_BREAK_DAYS:
                breaks.append([i, j])
            i = j + 1
        else:
            i += 1
    merged: list[list[int]] = []
    for b in breaks:
        if merged:
            gap = range(merged[-1][1] + 1, b[0])
            gap_km = sum(run_km.get(days[k], 0.0) for k in gap)
            if len(gap) <= MERGE_GAP_DAYS and gap_km < MERGE_GAP_MAX_KM:
                merged[-1][1] = b[1]
                continue
        merged.append(b)
    phases = [Phase(BREAK, days[a], None if b == len(days) - 1 else days[b], "garmin") for a, b in merged]
    if workout_days is None or not rated_days:
        return phases

    # Easy only: running days the watch rated, none of them a workout. A stretch ends at a workout, a break, or a
    # running day without a rating (unknown).
    in_break = [any(p.covers(d) for p in phases) for d in days]
    after_break = {p.end + dt.timedelta(days=1) for p in phases if p.end}
    easy: list[Phase] = []
    run_start = None
    for k, d in enumerate(days + [None]):
        stop = (d is None or in_break[k] or d in workout_days
                or (run_minutes.get(d, 0.0) > 0 and d not in rated_days))
        if run_start is None and not stop:
            run_start = d
        elif run_start is not None and stop:
            end = days[k - 1]
            length = (end - run_start).days + 1
            if run_start in after_break or length >= MIN_EASY_DAYS:
                easy.append(Phase(EASY, run_start, None if d is None else end, "garmin"))
            run_start = None
    return sorted(phases + easy, key=lambda p: p.start)


def easy_run_efficiency(runs: list[dict]) -> float | None:
    """Meters per heartbeat over easy runs: sum of distance / sum of beats (heart rate x minutes)."""
    meters = sum(r["distance_m"] for r in runs)
    beats = sum(r["average_hr"] * r["moving_s"] / 60.0 for r in runs)
    return meters / beats if beats > 0 and not math.isclose(beats, 0.0) else None
