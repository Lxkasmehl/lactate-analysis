import datetime as dt

import pytest

from lactate_analysis import detraining as d

SINCE = dt.date(2026, 11, 18)


def usual(days_before=60, days_after=0, minutes=60.0, skip=()):
    """Running minutes per day: `minutes` every day except Sundays and `skip`."""
    out = {}
    for i in range(-days_before, days_after + 1):
        day = SINCE + dt.timedelta(days=i)
        if day.weekday() != 6 and day not in skip:
            out[day] = minutes
    return out


def test_normal_training_needs_no_correction():
    c = d.correction(SINCE, SINCE + dt.timedelta(days=28), usual(days_after=28), [])
    assert c.median == pytest.approx(0.0, abs=0.002)


def test_break_costs_more_the_longer_it_lasts():
    def after_break(days):
        off = {SINCE + dt.timedelta(days=i) for i in range(1, days + 1)}
        return d.correction(SINCE, SINCE + dt.timedelta(days=days), usual(days_after=days, skip=off), []).median
    week, three_weeks = after_break(7), after_break(21)
    assert 0.0 < week < 0.02          # a week off: small, also because the 7-day mean ramps down
    assert 0.025 < three_weeks < 0.06  # about 3 to 5 %
    assert three_weeks > 2 * week


def test_way_back_after_a_break():
    off = {SINCE + dt.timedelta(days=i) for i in range(1, 15)}
    minutes = usual(days_after=70, skip=off)
    at = lambda n: d.correction(SINCE, SINCE + dt.timedelta(days=n), minutes, []).median  # noqa: E731
    assert at(14) > at(28) > at(42) and at(56) < 0.005


def test_reduced_training_costs_less_than_a_break():
    later = SINCE + dt.timedelta(days=21)
    reduced = d.correction(SINCE, later, None, [d.Phase("reduced", SINCE, later)])
    stopped = d.correction(SINCE, later, None, [d.Phase("break", SINCE, later)])
    assert 0 < reduced.median < stopped.median / 2
    assert stopped.lo < stopped.median < stopped.hi


def test_manual_phase_wins_over_the_watch():
    # The watch says normal training; the athlete says it was a break (e.g. running while injured didn't count)
    later = SINCE + dt.timedelta(days=14)
    c = d.correction(SINCE, later, usual(days_after=14), [d.Phase("break", SINCE + dt.timedelta(days=1), later)])
    assert c.median > 0.02
    assert d.correction(SINCE, SINCE, usual(), []).median == 0.0  # measured today: nothing to correct


def test_detect_phases_from_watch_data():
    today = SINCE + dt.timedelta(days=40)
    off = {SINCE + dt.timedelta(days=i) for i in range(10, 17)}             # a week off
    minutes = usual(days_after=40, skip=off)
    for i in range(17, 24):                                                    # then a week at a third
        minutes[SINCE + dt.timedelta(days=i)] = 20.0
    km = {day: m / 5 for day, m in minutes.items()}
    phases = d.detect_phases(km, minutes, today)
    kinds = [(p.kind, p.start, p.end) for p in phases]
    assert ("break", SINCE + dt.timedelta(days=10), SINCE + dt.timedelta(days=16)) in kinds
    assert any(k == "reduced" for k, _, _ in kinds)


def test_easy_run_efficiency():
    runs = [{"distance_m": 10000, "average_hr": 140, "moving_s": 2400}]
    assert d.easy_run_efficiency(runs) == pytest.approx(10000 / (140 * 40))
    assert d.easy_run_efficiency([]) is None
