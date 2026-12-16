# Lactate analysis

Turns lactate measurements from threshold training into a fitness trend, target paces for any workout and the
effect of conditions (heat, treadmill, shoes, rep length, ...), with a Bayesian model fitted to the athlete's own
data and literature priors.

| Folder | What |
|---|---|
| [`engine/`](engine/README.md) | The statistics engine (Python, PyMC): features, model, summary. Also a CLI that builds a static HTML report from a spreadsheet. |
| `api/` | Web API (FastAPI, SQLAlchemy, Alembic): accounts (password + passkeys), training sessions, coach access, model worker. |
| `web/` | Web app (React, TypeScript, Vite, Tailwind, Plotly). |

## How the app works

- Sessions are stored as whole workouts: every rep, the lactate measurements after some of them, and the conditions.
- Every change queues a model fit (`model_runs` table). A separate worker process takes one fit at a time (a few
  minutes of CPU), and the app shows the newest finished result. A fit with unchanged input reuses the last result.
- The planner and the session comparison run in the browser on posterior draws from the fit.
- Athletes see their own data; a coach sees an athlete's data once the athlete accepts the link. Only athletes edit.

## Development

```bash
python -m venv .venv && .venv/bin/pip install -e "engine[dev]" -e "api[dev]"
(cd engine && ../.venv/bin/pytest -q) && (cd api/tests && ../../.venv/bin/pytest -q)

# API on :8010 with a local SQLite database
export LACTATE_DB_URL=sqlite:///./dev.db LACTATE_SECURE_COOKIES=0 LACTATE_DOMAIN=localhost:5173
.venv/bin/lactate-admin migrate
.venv/bin/lactate-admin create-user --email you@example.com --name You
.venv/bin/lactate-admin import-sheet --email you@example.com --source <xlsx or Google Sheets link>
.venv/bin/uvicorn --factory lactate_api.app:create_app --port 8010 &
.venv/bin/lactate-worker &

cd web && npm install && npm run dev   # http://localhost:5173, proxies /api to :8010
```

## Configuration (environment)

| Variable | Meaning |
|---|---|
| `LACTATE_DB_URL` | `postgresql://user:pass@host/db` (or `sqlite:///file.db` for development) |
| `LACTATE_DOMAIN` | Public host name; passkeys are bound to it |
| `LACTATE_SECURE_COOKIES` | `1` (default) behind HTTPS, `0` for local HTTP |
| `LACTATE_STATIC_DIR` | Built frontend to serve (set in the Docker image) |

The Docker image (`Dockerfile`) contains both; run it once as the API (default command, migrates on start) and once
with `lactate-worker`.
