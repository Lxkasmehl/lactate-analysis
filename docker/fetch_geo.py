"""Download DB-IP "IP to City Lite" (CC BY 4.0, https://db-ip.com) for the operator statistics, as redistributed in
MaxMind format by the ip-location-db project (https://github.com/sapics/ip-location-db, updated monthly).
Failing is fine: the app then just shows no location."""
import shutil
import urllib.request

BASE = "https://github.com/sapics/ip-location-db/releases/download/latest"
for name in ("dbip-city-ipv4.mmdb", "dbip-city-ipv6.mmdb"):
    try:
        with urllib.request.urlopen(f"{BASE}/{name}", timeout=300) as response, open(f"/geo/{name}.part", "wb") as out:
            shutil.copyfileobj(response, out)
        shutil.move(f"/geo/{name}.part", f"/geo/{name}")
        print("geo database:", name)
    except Exception as exc:  # noqa: BLE001
        print("geo download failed:", name, exc)
