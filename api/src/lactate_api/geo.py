"""Country and city of an IP address, from a local copy of DB-IP "IP to City Lite" (CC BY 4.0, https://db-ip.com),
in the MaxMind format of the ip-location-db project (one file for IPv4, one for IPv6).

The lookup happens on our own server; only country, city and the city's coordinates are kept, never the address.
The database files are downloaded when the image is built (docker/fetch_geo.py); without them there is no location."""
from __future__ import annotations

import ipaddress
import logging
import os
from functools import lru_cache

log = logging.getLogger("lactate.geo")
DEFAULT_DIR = "/app/geo"


@lru_cache(maxsize=2)
def _reader(version: int = 4):
    path = os.path.join(os.environ.get("LACTATE_GEOIP_DIR", DEFAULT_DIR), f"dbip-city-ipv{version}.mmdb")
    if not os.path.exists(path):
        return None
    try:
        import maxminddb
        return maxminddb.open_database(path)
    except Exception:  # noqa: BLE001 - no location is better than no app
        log.exception("could not open the location database %s", path)
        return None


def available() -> bool:
    return _reader(4) is not None or _reader(6) is not None


def lookup(ip: str) -> dict:
    """{"country": "DE", "city": "Nuremberg", "lat": 49.45, "lon": 11.08}, or {} when unknown or private."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return {}
    if not addr.is_global:
        return {}
    reader = _reader(addr.version)
    if reader is None:
        return {}
    try:
        rec = reader.get(str(addr)) or {}
    except Exception:  # noqa: BLE001
        return {}
    if "country_code" in rec:  # ip-location-db: flat records
        country, city = rec.get("country_code") or "", rec.get("city") or ""
        loc = {"latitude": rec.get("latitude"), "longitude": rec.get("longitude")}
    else:  # DB-IP's own or GeoLite2 layout
        country = (rec.get("country") or {}).get("iso_code") or ""
        city = ((rec.get("city") or {}).get("names") or {}).get("en") or ""
        loc = rec.get("location") or {}
    out = {"country": country[:2], "city": city[:80]}
    if loc.get("latitude") is not None and loc.get("longitude") is not None:
        out["lat"], out["lon"] = round(loc["latitude"], 2), round(loc["longitude"], 2)
    return out
