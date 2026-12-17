"""Country and city of an IP address, from a local DB-IP "IP to City Lite" database (CC BY 4.0, https://db-ip.com).

The lookup happens on our own server; only country, city and the city's coordinates are kept, never the address.
The database file is downloaded when the image is built (see the Dockerfile); without it there is no location."""
from __future__ import annotations

import ipaddress
import logging
import os
from functools import lru_cache

log = logging.getLogger("lactate.geo")
DEFAULT_PATH = "/app/geo/dbip-city-lite.mmdb"


@lru_cache(maxsize=1)
def _reader():
    path = os.environ.get("LACTATE_GEOIP_DB", DEFAULT_PATH)
    if not os.path.exists(path):
        return None
    try:
        import maxminddb
        return maxminddb.open_database(path)
    except Exception:  # noqa: BLE001 - no location is better than no app
        log.exception("could not open the location database")
        return None


def lookup(ip: str) -> dict:
    """{"country": "DE", "city": "Nuremberg", "lat": 49.45, "lon": 11.08}, or {} when unknown or private."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return {}
    if not addr.is_global:
        return {}
    reader = _reader()
    if reader is None:
        return {}
    try:
        rec = reader.get(str(addr)) or {}
    except Exception:  # noqa: BLE001
        return {}
    country = (rec.get("country") or {}).get("iso_code") or ""
    city = ((rec.get("city") or {}).get("names") or {}).get("en") or ""
    loc = rec.get("location") or {}
    out = {"country": country[:2], "city": city[:80]}
    if loc.get("latitude") is not None and loc.get("longitude") is not None:
        out["lat"], out["lon"] = round(loc["latitude"], 2), round(loc["longitude"], 2)
    return out
