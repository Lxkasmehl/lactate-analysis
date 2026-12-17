"""Download DB-IP "IP to City Lite" (CC BY 4.0, https://db-ip.com) for the operator statistics: this month's file,
or last month's early in a month. Failing is fine: the app then just shows no location."""
import datetime as dt
import gzip
import shutil
import urllib.request

today = dt.date.today()
for month in (today, today.replace(day=1) - dt.timedelta(days=1)):
    url = f"https://download.db-ip.com/free/dbip-city-lite-{month:%Y-%m}.mmdb.gz"
    try:
        with urllib.request.urlopen(url, timeout=180) as response, open("/geo/dbip-city-lite.mmdb", "wb") as out:
            shutil.copyfileobj(gzip.GzipFile(fileobj=response), out)
        print("geo database:", url)
        break
    except Exception as exc:  # noqa: BLE001
        print("geo download failed:", url, exc)
