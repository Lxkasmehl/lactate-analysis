import datetime as dt

import pytest

from fitfile import activity
from lactate_api import watch

START = dt.datetime(2026, 12, 1, 16, 30, tzinfo=dt.UTC)
# warm-up, 3x1000 m with 60 s rests, cool-down
LAPS = [(3000, 900, 140), (1000, 200, 165), (150, 60, 150), (1000, 199, 168), (150, 61, 152),
        (1000, 197, 171), (2000, 700, 145)]


@pytest.fixture
def weather(monkeypatch):
    calls = []

    def fake(lat, lon, start, end, need_offset=True):
        calls.append((lat, lon, need_offset))
        return {"temperature_c": 6.4, "humidity_pct": 81.0, "utc_offset_s": 3600}
    monkeypatch.setattr(watch, "fetch_weather", fake)
    return calls


def test_reads_laps_start_and_position():
    fit = watch.read_fit(activity(LAPS, START))
    assert len(fit["laps"]) == 7
    assert fit["laps"][1] == {"distance_m": 1000.0, "duration_s": 200.0, "elapsed_s": 200.0, "avg_hr": 165}
    assert fit["start"] == START
    assert fit["position"] == pytest.approx((48.14, 11.58), abs=1e-6)
    assert fit["utc_offset_s"] == 3600


def test_analyze_fills_the_form(weather):
    r = watch.analyze(activity(LAPS, START), "3x1000m/60s")
    assert (r["date"], r["period"], r["outdoor"]) == ("2026-12-01", "PM", True)
    assert r["weather"] == {"temperature_c": 6.4, "humidity_pct": 81.0}
    assert weather == [(pytest.approx(48.14), pytest.approx(11.58), False)]  # the watch knew the local time
    m = r["match"]
    assert m["ok"] and not m["ambiguous"]
    assert [(x["lap"], x["duration_s"], x["heart_rate"], x["rest_s"]) for x in m["reps"]] == [
        (2, 200.0, 165, 60), (4, 199.0, 168, 61), (6, 197.0, 171, 60)]
    assert all(x["distance_m"] == 1000 for x in m["reps"])


def test_indoor_file_has_no_weather(weather):
    r = watch.analyze(activity(LAPS, START, position=None), None)
    assert r["outdoor"] is False and r["weather"] is None and r["match"] is None
    assert weather == []
    assert r["date"] == "2026-12-01"  # from the watch's local time


def test_time_based_reps_and_the_athletes_distance():
    laps = [{"distance_m": 2900, "duration_s": 600, "elapsed_s": 600, "avg_hr": 160},
            {"distance_m": 180, "duration_s": 60, "elapsed_s": 60, "avg_hr": 140},
            {"distance_m": 2880, "duration_s": 601, "elapsed_s": 601, "avg_hr": 163}]
    m = watch.match_laps(laps, watch.parse_workout("2x10min/60s"))
    assert m["ok"] and [x["distance_m"] for x in m["reps"]] == [2900, 2880]
    # stated distances win (a short indoor track measures short for every rep)
    short = [{**lap, "distance_m": 330} if i % 2 == 0 else lap for i, lap in enumerate(laps)]
    short = [{**lap, "duration_s": 75, "elapsed_s": 75} if i % 2 == 0 else lap for i, lap in enumerate(short)]
    m = watch.match_laps(short, watch.parse_workout("2x400m/60s"))
    assert m["ok"] and [x["distance_m"] for x in m["reps"]] == [400, 400]


def test_missing_reps_are_reported():
    m = watch.match_laps([{"distance_m": 5000, "duration_s": 1500, "elapsed_s": 1500, "avg_hr": None}],
                         watch.parse_workout("4x1000m/60s"))
    assert not m["ok"] and "4x 1000 m" in m["reason"]


def test_bad_input():
    with pytest.raises(watch.WatchError):
        watch.read_fit(b"not a fit file at all")
    with pytest.raises(watch.WatchError):
        watch.parse_workout("fast stuff")


def test_endpoint(make_user, client_for, link, weather):
    athlete, coach = make_user("a@example.com"), make_user("c@example.com")
    link(coach, athlete)
    url = f"/api/athletes/{athlete.id}/watch-file?workout=3x1000m/60s"
    r = client_for(athlete).post(url, content=activity(LAPS, START), headers={"Content-Type": "application/octet-stream"})
    assert r.status_code == 200, r.text
    assert len(r.json()["match"]["reps"]) == 3
    assert client_for(athlete).post(url, content=b"junk").status_code == 422
    assert client_for(coach).post(url, content=activity(LAPS, START)).status_code == 403
