"""Fitness lost (and regained) since the last lactate measurement, from training load.

Lactate data never see a break: athletes rarely measure in the weeks after one. So the trend from the last
measurement is carried forward and corrected by what happened since: days without running, weeks with much less
volume, and the way back. The correction is deliberately simple and transparent, with priors from the detraining
literature and wide uncertainty:

- Complete break: threshold pace slows with saturation, about 3 % after 2 weeks and 5 % after 4 weeks (Coyle et al.
  1984; Mujika & Padilla 2000, short-term detraining in trained runners).
- Reduced volume at a lower load costs much less than stopping (Hickson et al. 1985: a third of the volume kept
  endurance for weeks), here about 0.3 of a break day at half the usual load.
- Normal training brings it back faster than it was lost (half-life about 10 days).

Daily load is 0..1: the 7-day mean of running minutes relative to the usual level before the last measurement
(watch data), or from phases the athlete entered (break 0, reduced 0.5). Phases entered by hand win over the watch.
"""
from __future__ import annotations

import datetime as dt
import math
from dataclasses import dataclass

import numpy as np

BREAK_LOAD = 0.0
REDUCED_LOAD = 0.5
BASELINE_DAYS = 42  # the usual level: six weeks before the last measurement
ROLLING_DAYS = 7    # a normal rest day isn't a break: load is a 7-day mean
N_DRAWS = 1000

# Priors (medians and log-scale spreads); see the module docstring for the sources.
LOSS_AFTER_14_DAYS = (0.03, 0.45)   # fraction of threshold pace after 14 days without running
PLATEAU = (0.10, 0.35)              # most that can be lost (long breaks level off)
REDUCED_WEIGHT = (0.3, 0.5)         # a day at half the load, relative to a break day
REGAIN_HALF_LIFE_DAYS = (10.0, 0.4)


@dataclass
class Phase:
    kind: str  # "break" or "reduced"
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
    # D(t) = plateau * (1 - exp(-t / tau)) during a break; tau from the loss after 14 days
    tau = -14.0 / np.log(1.0 - loss14 / plateau)
    return {"plateau": plateau, "tau": tau, "reduced_weight": np.clip(lognormal(REDUCED_WEIGHT), 0.0, 1.0),
            "half_life": lognormal(REGAIN_HALF_LIFE_DAYS)}


def _loss_weight(load: float, reduced_weight: np.ndarray) -> np.ndarray:
    """How much a day at this load counts as a break day: 1 when not running, reduced_weight at half the load,
    0 at the usual load."""
    if load <= 0.15:
        return np.ones_like(reduced_weight)
    return np.clip(reduced_weight * (1.0 - load) / (1.0 - REDUCED_LOAD), 0.0, 1.0)


def daily_load(since: dt.date, until: dt.date, run_minutes: dict[dt.date, float] | None,
               phases: list[Phase]) -> list[float]:
    """Load for each day after `since` up to `until` (inclusive)."""
    days = [since + dt.timedelta(days=i) for i in range(1, (until - since).days + 1)]
    base = None
    if run_minutes:
        before = [run_minutes.get(since - dt.timedelta(days=i), 0.0) for i in range(BASELINE_DAYS)]
        base = sum(before) / BASELINE_DAYS if sum(before) > 0 else None
    out = []
    for day in days:
        manual = next((p for p in phases if p.source == "manual" and p.covers(day)), None)
        if manual is not None:
            out.append(BREAK_LOAD if manual.kind == "break" else REDUCED_LOAD)
            continue
        if base is not None and any(p.kind == "break" and p.covers(day) for p in phases):
            out.append(BREAK_LOAD)  # a found break is a break from its first day, not after a week of averaging
            continue
        if base is not None:
            # Days of an earlier break already counted as a break: after it, the mean covers only the days since,
            # so the break doesn't weigh a second time in the first week back.
            in_break = lambda d: any(p.kind == "break" and p.covers(d) for p in phases)
            window = [day - dt.timedelta(days=i) for i in range(ROLLING_DAYS)]
            if not in_break(day):
                window = [d for d in window if not in_break(d)]
            out.append(min(sum(run_minutes.get(d, 0.0) for d in window) / len(window) / base, 1.0))
            continue
        other = next((p for p in phases if p.covers(day)), None)
        out.append(1.0 if other is None else BREAK_LOAD if other.kind == "break" else REDUCED_LOAD)
    return out


def correction(since: dt.date, until: dt.date, run_minutes: dict[dt.date, float] | None, phases: list[Phase],
               seed: int = 0) -> Correction:
    """Deficit from `since` (the last measurement, deficit 0) to `until`."""
    loads = daily_load(since, until, run_minutes, phases)
    p = _draws(np.random.default_rng(seed), N_DRAWS)
    deficit = np.zeros(N_DRAWS)
    daily = []
    regain = np.log(2.0) / p["half_life"]
    for load in loads:
        w = _loss_weight(load, p["reduced_weight"])
        deficit = deficit + w * (p["plateau"] - deficit) / p["tau"] - load * deficit * regain
        deficit = np.clip(deficit, 0.0, p["plateau"])
        daily.append(float(np.median(deficit)))
    lo, med, hi = (np.quantile(deficit, q) for q in (0.1, 0.5, 0.9)) if loads else (0.0, 0.0, 0.0)
    relevant = [ph for ph in phases if (ph.end is None or ph.end > since) and ph.start <= until]
    return Correction(since, until, float(med), float(lo), float(hi), daily, relevant)


# ---------- phases from watch data ----------

MIN_BREAK_DAYS = 3        # days in a row without running
MERGE_GAP_DAYS = 7        # a few easy runs in the middle don't end a break ...
MERGE_GAP_MAX_KM = 60.0   # ... as long as they add up to less than this
REDUCED_SHARE = 0.6       # a week under 60 % of the six weeks before


def detect_phases(run_km: dict[dt.date, float], run_minutes: dict[dt.date, float], today: dt.date) -> list[Phase]:
    """Breaks (3+ days without running, merged across short gaps) and reduced weeks, as in the training diary's
    analysis. Needs a continuous history: days missing from the dicts count as no running."""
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
    phases = [Phase("break", days[a], None if b == len(days) - 1 else days[b], "garmin") for a, b in merged]

    # Reduced: whole weeks (Monday to Sunday) under 60 % of the mean of the six weeks before, not already a break
    monday = first - dt.timedelta(days=first.weekday())
    weeks = []
    while monday <= today:
        weeks.append((monday, sum(run_minutes.get(monday + dt.timedelta(days=k), 0.0) for k in range(7))))
        monday += dt.timedelta(days=7)
    reduced: list[Phase] = []
    for n in range(6, len(weeks)):
        start, minutes = weeks[n]
        usual = sum(m for _, m in weeks[n - 6:n]) / 6
        end = start + dt.timedelta(days=6)
        in_break = any(p.start <= end and (p.end is None or p.end >= start) for p in phases)
        if usual > 0 and minutes < REDUCED_SHARE * usual and not in_break and end <= today:
            if reduced and reduced[-1].end == start - dt.timedelta(days=1):
                reduced[-1].end = end
            else:
                reduced.append(Phase("reduced", start, end, "garmin"))
    return sorted(phases + reduced, key=lambda p: p.start)


def easy_run_efficiency(runs: list[dict]) -> float | None:
    """Meters per heartbeat over easy runs: sum of distance / sum of beats (heart rate x minutes)."""
    meters = sum(r["distance_m"] for r in runs)
    beats = sum(r["average_hr"] * r["moving_s"] / 60.0 for r in runs)
    return meters / beats if beats > 0 and not math.isclose(beats, 0.0) else None
