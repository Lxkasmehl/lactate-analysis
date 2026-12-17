import datetime as dt

import pytest

from lactate_analysis import detraining as d

SINCE = dt.date(2026, 11, 18)
day = lambda n: SINCE + dt.timedelta(days=n)  # noqa: E731


def corr(n, phases, workouts=frozenset()):
    return d.correction(SINCE, day(n), phases, set(workouts))


def test_normal_training_needs_no_correction():
    assert corr(28, []).median == 0.0
    assert d.correction(SINCE, SINCE, [d.Phase("break", day(1), day(5))]).median == 0.0  # measured today


def test_break_costs_more_the_longer_it_lasts():
    week = corr(7, [d.Phase("break", day(1), day(7))]).median
    two = corr(14, [d.Phase("break", day(1), day(14))])
    assert 0.01 < week < 0.025
    assert two.median == pytest.approx(0.03, abs=0.004)  # the prior: about 3 % after two weeks
    assert two.lo < two.median < two.hi and two.median > 1.5 * week


def test_workouts_bring_it_back_easy_running_only_partly():
    brk = d.Phase("break", day(1), day(14))
    back_to_workouts = corr(42, [brk]).median
    easy_only = corr(42, [brk, d.Phase("easy", day(15), None)]).median
    assert back_to_workouts < 0.003            # four weeks of normal training: about gone
    assert 0.012 < easy_only < 0.03            # four weeks of easy running: still clearly there
    # after ten weeks of easy running it settles at a small lasting deficit
    long_easy = corr(84, [brk, d.Phase("easy", day(15), None)]).median
    assert 0.008 < long_easy < easy_only
    # then a few weeks with workouts
    after = d.correction(SINCE, day(98), [brk, d.Phase("easy", day(15), day(84))]).median
    assert after < 0.004


def test_easy_only_without_a_break_costs_a_little():
    c = corr(42, [d.Phase("easy", day(1), None)])
    assert 0.003 < c.median < 0.012


def test_manual_phase_wins_and_workouts_end_easy_only():
    watch = d.Phase("easy", day(1), day(20), "garmin")
    mine = d.Phase("break", day(1), day(10))
    assert d.day_states(SINCE, day(12), [watch, mine])[:10] == ["break"] * 10
    assert d.day_states(SINCE, day(3), [watch], {day(2)}) == ["easy", "train", "easy"]
    assert d.day_states(SINCE, day(2), [mine], {day(2)}) == ["break", "break"]  # the athlete said break


def test_anchor_before_the_break():
    meas = [day(-30), day(0), day(40)]
    brk = d.Phase("break", day(10), day(20))
    assert d.anchor(meas, [brk], day(45)) == day(0)      # measured after the break: still from before it
    assert d.anchor(meas, [], day(45)) == day(40)
    assert d.anchor(meas, [d.Phase("break", day(-400), day(-390))], day(45)) == day(40)  # long ago
    assert d.anchor([], [brk], day(45)) is None
    # an older episode doesn't pull the start back; break plus easy running right after it is one episode
    meas2 = [day(-100), day(-50), day(0)]
    old, new = d.Phase("break", day(-90), day(-80)), d.Phase("break", day(10), day(15))
    assert d.anchor(meas2, [old, new], day(20)) == day(0)
    assert d.anchor(meas2, [d.Phase("break", day(-60), day(-45)), d.Phase("easy", day(-44), day(5))], day(20)) == day(-100)


def test_detect_phases_from_watch_data():
    today = day(60)
    minutes = {day(i): 60.0 for i in range(-60, 61) if not 10 <= i <= 16}   # a week off
    km = {k: v / 5 for k, v in minutes.items()}
    rated = set(minutes)
    workouts = {day(i) for i in range(-60, 61) if day(i).weekday() in (1, 4) and not 10 <= i <= 40}
    phases = d.detect_phases(km, minutes, today, workouts, rated)
    kinds = [(p.kind, p.start) for p in phases]
    assert ("break", day(10)) in kinds
    easy = next(p for p in phases if p.kind == "easy")
    assert easy.start == day(17) and easy.end < min(w for w in workouts if w > day(40))
    # without ratings (older watch data) nothing is assumed about workouts
    assert [p.kind for p in d.detect_phases(km, minutes, today, workouts, set())] == ["break"]


def test_easy_run_efficiency():
    runs = [{"distance_m": 10000, "average_hr": 140, "moving_s": 2400}]
    assert d.easy_run_efficiency(runs) == pytest.approx(10000 / (140 * 40))
    assert d.easy_run_efficiency([]) is None
