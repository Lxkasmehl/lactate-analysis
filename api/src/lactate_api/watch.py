"""Watch files: read the laps of a FIT file, find the reps of a workout in them, and look up the weather.

The athlete's words win for distances: indoors or on a curvy course the watch measures 330 m for a 400.
Only times and heart rate come from the watch. The laps are expected as recorded with the lap button:
one lap per rep and one per rest. Warm-up, strides and cool-down are laps that no segment uses.
The lap matching is the one RunSync uses for workouts confirmed in the Telegram bot.

Privacy: the file is read in memory and dropped. Only the start position, rounded to about 1 km, leaves the
server, to ask Open-Meteo for the temperature; neither the file nor the position is stored.
"""
from __future__ import annotations

import datetime as dt
import io
import logging
import math
import re
from statistics import mean, median, pstdev

import fitdecode
import httpx

log = logging.getLogger(__name__)

MAX_FILE_BYTES = 15 * 1024 * 1024
SEMICIRCLE = 180 / 2**31

# Matching tolerances (as in RunSync)
DISTANCE_RATIO = (0.6, 1.6)      # watch distance / stated distance (indoor tracks measure far too short)
DURATION_TOLERANCE = (3, 0.1)    # seconds, share of the stated duration (whichever is larger)
REST_SLOWER = 0.85               # a rest lap is slower than this share of the slowest rep
GAP_PENALTY = 0.3                # segments usually follow each other with exactly one rest lap in between
AMBIGUOUS_MARGIN = 0.05


class WatchError(ValueError):
    pass


# ---------- FIT ----------

def read_fit(data: bytes) -> dict:
    """Laps, start time, start position and the watch's local time offset of a FIT activity."""
    if len(data) > MAX_FILE_BYTES:
        raise WatchError("The file is too large for an activity.")
    laps, start, lat, lon, offset, sport = [], None, None, None, None, None
    try:
        with fitdecode.FitReader(io.BytesIO(data), check_crc=fitdecode.CrcCheck.WARN) as fit:
            for frame in fit:
                if not isinstance(frame, fitdecode.FitDataMessage):
                    continue
                get = lambda name: frame.get_value(name, fallback=None)  # noqa: E731
                if frame.name == "lap":
                    timer, elapsed = get("total_timer_time"), get("total_elapsed_time")
                    laps.append({
                        "distance_m": float(get("total_distance") or 0),
                        "duration_s": float(timer if timer is not None else elapsed or 0),
                        "elapsed_s": float(elapsed if elapsed is not None else timer or 0),
                        "avg_hr": get("avg_heart_rate"),
                    })
                    if start is None:
                        start = get("start_time")
                    if lat is None and get("start_position_lat") is not None:
                        lat, lon = get("start_position_lat"), get("start_position_long")
                elif frame.name == "session":
                    start = get("start_time") or start
                    sport = get("sub_sport") or get("sport")
                    if get("start_position_lat") is not None:
                        lat, lon = get("start_position_lat"), get("start_position_long")
                elif frame.name == "record" and lat is None and get("position_lat") is not None:
                    lat, lon = get("position_lat"), get("position_long")
                elif frame.name == "activity":
                    ts, local = get("timestamp"), get("local_timestamp")
                    if isinstance(ts, dt.datetime) and local is not None:
                        local_dt = local if isinstance(local, dt.datetime) else dt.datetime.fromtimestamp(
                            631065600 + int(local), dt.UTC)
                        offset = round((local_dt.replace(tzinfo=None) - ts.replace(tzinfo=None)).total_seconds() / 900) * 900
    except fitdecode.FitError as exc:
        raise WatchError("This doesn't look like a FIT activity file.") from exc
    if not laps:
        raise WatchError("The file has no laps.")
    if isinstance(start, dt.datetime) and start.tzinfo is None:
        start = start.replace(tzinfo=dt.UTC)
    position = None
    if isinstance(lat, int) and isinstance(lon, int):
        position = (lat * SEMICIRCLE, lon * SEMICIRCLE)
    elif isinstance(lat, float) and isinstance(lon, float):
        position = (lat, lon)
    return {"start": start if isinstance(start, dt.datetime) else None, "position": position,
            "utc_offset_s": offset, "sport": str(sport) if sport is not None else None, "laps": laps}


# ---------- Workout text ----------

SEGMENT = re.compile(
    r"^(\d+)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(m|km|mi|mile|miles|min|mins|s|sec)?"
    r"\s*(?:/\s*(\d+(?:[.,]\d+)?)\s*(s|sec|min|mins)?)?$", re.IGNORECASE)


def parse_workout(text: str) -> list[dict]:
    """Segments of "4x1600m/60s + 4x400m/30s"; a rest left out stays unknown (the laps tell)."""
    segments = []
    for raw in text.split("+"):
        part = raw.strip()
        if not part:
            continue
        m = SEGMENT.match(part)
        if not m:
            raise WatchError(f'Couldn\'t read "{part}". Use e.g. 3x10min/60s or 5x1000m/60s.')
        value = float(m[2].replace(",", "."))
        unit = (m[3] or "m").lower()
        rest = float(m[4].replace(",", ".")) if m[4] else None
        if rest is not None and m[5] and m[5].lower().startswith("min"):
            rest *= 60
        seg = {"reps": int(m[1]), "distance_m": None, "duration_s": None, "rest_s": rest,
               "speed_kmh": None, "pace_s_per_km": None}
        if unit.startswith("min"):
            seg["duration_s"] = value * 60
        elif unit in ("s", "sec"):
            seg["duration_s"] = value
        elif unit == "km":
            seg["distance_m"] = value * 1000
        elif unit.startswith("mi"):
            seg["distance_m"] = value * 1609.34
        else:
            seg["distance_m"] = value
        if seg["reps"] < 1:
            raise WatchError(f'"{part}" has no reps.')
        segments.append(seg)
    if not segments:
        raise WatchError("Describe the workout, e.g. 3x10min/60s.")
    if sum(s["reps"] for s in segments) > 60:
        raise WatchError("That's more than 60 reps; split it up.")
    return segments


def label(seg: dict) -> str:
    what = (f"{seg['distance_m']:g} m" if seg["distance_m"] else f"{seg['duration_s'] / 60:g} min")
    return f"{seg['reps']}x {what}"


# ---------- Matching (from RunSync) ----------

def _speed(lap):
    return lap["distance_m"] / lap["duration_s"] if lap.get("duration_s") else 0


def _placement(laps, seg, start):
    """Cost of putting the reps of a segment on laps start, start+2, ... (rests in between), or None if they don't fit."""
    step = 1 if seg["rest_s"] == 0 else 2
    seg_idx = [start + step * i for i in range(seg["reps"])]
    n = len(seg_idx)
    if seg_idx[-1] >= len(laps):
        return None
    reps = [laps[i] for i in seg_idx]
    rests = [laps[i + 1] for i in seg_idx[:-1]] if step == 2 else []
    if any(not lap.get("duration_s") for lap in reps):
        return None

    if seg["duration_s"]:
        target = seg["duration_s"]
        allowed = max(DURATION_TOLERANCE[0], DURATION_TOLERANCE[1] * target)
        if any(abs(lap["duration_s"] - target) > allowed for lap in reps):
            return None
        cost = mean(abs(lap["duration_s"] - target) / target for lap in reps)
    else:
        if any(not lap["distance_m"] for lap in reps):
            return None
        ratios = [lap["distance_m"] / seg["distance_m"] for lap in reps]
        if any(not DISTANCE_RATIO[0] <= r <= DISTANCE_RATIO[1] for r in ratios):
            return None
        logs = [math.log(r) for r in ratios]
        # Consistent reps matter more than the absolute distance (a short indoor track is short for every rep)
        cost = abs(median(logs)) + (5 * pstdev(logs) if n > 1 else 0)

    if not seg["rest_s"]:
        # Rest length unknown: rest laps must at least be clearly slower
        slowest = min(_speed(lap) for lap in reps)
        if any(_speed(lap) > REST_SLOWER * slowest for lap in rests):
            return None
    elif rests:
        rest = seg["rest_s"]
        if any(not 0.5 * rest - 5 <= lap["elapsed_s"] <= 2 * rest + 15 for lap in rests):
            return None
        cost += 0.5 * mean(abs(lap["elapsed_s"] - rest) / rest for lap in rests)
    return {"start": start, "end": seg_idx[-1], "laps": seg_idx, "cost": cost}


def _best_path(candidates, forbidden=None):
    """Cheapest choice of one placement per segment in lap order. forbidden: (segment, start) to leave out."""
    best = []
    for k, options in enumerate(candidates):
        row = []
        for c in options:
            if forbidden == (k, c["start"]):
                row.append(None)
                continue
            if k == 0:
                row.append((c["cost"], None))
                continue
            prev = [(best[k - 1][j][0] + (0 if c["start"] - p["end"] == 2 else GAP_PENALTY), j)
                    for j, p in enumerate(candidates[k - 1]) if best[k - 1][j] and p["end"] < c["start"]]
            row.append((min(prev)[0] + c["cost"], min(prev)[1]) if prev else None)
        best.append(row)
    finals = [(r[0], j) for j, r in enumerate(best[-1]) if r]
    if not finals:
        return None, []
    total, j = min(finals)
    path = []
    for k in range(len(candidates) - 1, -1, -1):
        path.insert(0, candidates[k][j])
        j = best[k][j][1]
    return total, path


def rep_distance(seg, lap):
    """Stated distance; for time-based reps what the watch measured."""
    if seg["distance_m"]:
        return round(seg["distance_m"])
    return round(lap["distance_m"]) if lap["distance_m"] else None


def match_laps(laps: list[dict], segments: list[dict]) -> dict:
    """The laps of all reps: {"ok": True, "reps": [...], "ambiguous": bool, ...} or {"ok": False, "reason": ...}."""
    candidates = [[p for s in range(len(laps)) if (p := _placement(laps, seg, s))] for seg in segments]
    # A stated rest that fits no laps: try again with the rest length unknown (the measured rest then counts)
    rest_ignored = []
    for k, seg in enumerate(segments):
        if not candidates[k] and seg["rest_s"] is not None:
            loose = {**seg, "rest_s": None}
            if options := [p for s in range(len(laps)) if (p := _placement(laps, loose, s))]:
                candidates[k] = options
                segments = segments[:k] + [loose] + segments[k + 1:]
                rest_ignored.append(k)
    for seg, options in zip(segments, candidates):
        if not options:
            return {"ok": False, "reason": f"No {label(seg)} found in the laps."}
    total, path = _best_path(candidates)
    if path == []:
        return {"ok": False, "reason": "The segments are not in this order in the laps."}

    second = min((t for k, p in enumerate(path) if (t := _best_path(candidates, (k, p["start"]))[0]) is not None),
                 default=None)
    ambiguous = second is not None and second - total < AMBIGUOUS_MARGIN

    reps = []
    for k, (seg, placement) in enumerate(zip(segments, path)):
        for n, i in enumerate(placement["laps"]):
            lap = laps[i]
            # Rest after this rep: the next lap when rests are laps, else none
            last_of_all = k == len(path) - 1 and n == len(placement["laps"]) - 1
            if seg["rest_s"] == 0:
                rest = 0
            elif n < len(placement["laps"]) - 1 or (not last_of_all and path[k + 1]["start"] - placement["end"] == 2):
                rest = round(laps[i + 1]["elapsed_s"])
            else:
                rest = round(seg["rest_s"]) if seg["rest_s"] is not None else None
            reps.append({
                "number": len(reps) + 1, "lap": i + 1, "distance_m": rep_distance(seg, lap),
                "watch_distance_m": round(lap["distance_m"]), "duration_s": round(lap["duration_s"], 1),
                "rest_s": rest, "heart_rate": round(lap["avg_hr"]) if lap.get("avg_hr") else None,
            })
    return {"ok": True, "reps": reps, "ambiguous": ambiguous, "rest_ignored": rest_ignored}


# ---------- Weather ----------

FORECAST = "https://api.open-meteo.com/v1/forecast"
ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"


def fetch_weather(lat: float, lon: float, start: dt.datetime, end: dt.datetime, need_offset: bool = True) -> dict | None:
    """Temperature and humidity in the middle of the session, and the place's UTC offset; None when unavailable."""
    mid = start + (end - start) / 2
    days_ago = (dt.datetime.now(dt.UTC) - mid).days
    day = mid.date()
    params = {
        "latitude": round(lat, 2), "longitude": round(lon, 2),
        "hourly": "temperature_2m,relative_humidity_2m", "timezone": "GMT",
        "start_date": (day - dt.timedelta(days=1)).isoformat(), "end_date": (day + dt.timedelta(days=1)).isoformat(),
    }
    url = FORECAST if days_ago <= 60 else ARCHIVE
    try:
        r = httpx.get(url, params=params, timeout=10)
        r.raise_for_status()
        hourly = r.json()["hourly"]
        # Without the watch's local time, the place's offset (a second, tiny answer) gives the local date and AM/PM
        offset = None
        if need_offset:
            tz = httpx.get(FORECAST, params={"latitude": params["latitude"], "longitude": params["longitude"],
                                             "timezone": "auto", "forecast_days": 1, "current": "temperature_2m"}, timeout=10)
            offset = tz.json().get("utc_offset_seconds") if tz.status_code == 200 else None
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        log.warning("weather lookup failed: %s", exc)
        return None
    times = [dt.datetime.fromisoformat(t).replace(tzinfo=dt.UTC) for t in hourly["time"]]
    return {"temperature_c": _at(times, hourly["temperature_2m"], mid),
            "humidity_pct": _at(times, hourly["relative_humidity_2m"], mid), "utc_offset_s": offset}


def _at(times: list[dt.datetime], values: list, when: dt.datetime) -> float | None:
    """Linear interpolation between the hours around `when`."""
    for (t0, v0), (t1, v1) in zip(zip(times, values), zip(times[1:], values[1:])):
        if t0 <= when <= t1 and v0 is not None and v1 is not None:
            f = (when - t0) / (t1 - t0)
            return round(v0 + f * (v1 - v0), 1)
    return None


# ---------- Everything the form needs ----------

def analyze(data: bytes, workout: str | None) -> dict:
    """What the session form fills in from a watch file (and the workout text, if given)."""
    fit = read_fit(data)
    laps = fit["laps"]
    start = fit["start"]
    total = sum(lap["elapsed_s"] for lap in laps)
    weather = None
    if fit["position"] and start:
        weather = fetch_weather(*fit["position"], start, start + dt.timedelta(seconds=total),
                                need_offset=fit["utc_offset_s"] is None)
    offset = fit["utc_offset_s"]
    if offset is None and weather:
        offset = weather["utc_offset_s"]
    local = start + dt.timedelta(seconds=offset) if start and offset is not None else None
    result = {
        "start": start.isoformat() if start else None,
        "date": local.date().isoformat() if local else None,
        "period": ("AM" if local.hour < 12 else "PM") if local else None,
        "outdoor": fit["position"] is not None,
        "weather": {"temperature_c": weather["temperature_c"], "humidity_pct": weather["humidity_pct"]} if weather else None,
        "laps": [{"lap": i + 1, "distance_m": round(lap["distance_m"]), "duration_s": round(lap["duration_s"], 1),
                  "heart_rate": round(lap["avg_hr"]) if lap.get("avg_hr") else None} for i, lap in enumerate(laps)],
        "match": None,
    }
    if workout and workout.strip():
        result["match"] = match_laps(laps, parse_workout(workout))
    return result
