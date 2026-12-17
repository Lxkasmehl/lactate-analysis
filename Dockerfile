# Lactate web app: React frontend + FastAPI API + model worker in one image.
# The API container serves the built frontend; the worker runs the same image with `lactate-worker`.

# Stage 1: frontend (Vite)
FROM node:22-slim AS web
WORKDIR /build
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Location database for the operator statistics: DB-IP "IP to City Lite" (CC BY 4.0, https://db-ip.com), this month's
# or last month's. Docker keeps this layer cached; `docker compose build --no-cache lactate-api` fetches a fresh one.
# A failed download only means no location in the statistics.
FROM python:3.12-slim AS geo
COPY docker/fetch_geo.py /fetch_geo.py
RUN mkdir /geo && (python /fetch_geo.py || true)

# Stage 2: Python (engine + API). g++ lets PyTensor compile the model to C; without it sampling is far slower.
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY engine/pyproject.toml engine/README.md engine/
COPY engine/src engine/src
COPY api/pyproject.toml api/
COPY api/src api/src
RUN pip install --no-cache-dir ./engine ./api
RUN useradd -m -u 1000 app
COPY --from=web /build/dist /app/static
COPY --from=geo /geo /app/geo
USER app
ENV PYTHONUNBUFFERED=1 \
    LACTATE_STATIC_DIR=/app/static \
    MPLCONFIGDIR=/tmp/matplotlib
EXPOSE 8010
HEALTHCHECK --interval=1m --timeout=5s CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8010/api/health')"
CMD ["sh", "-c", "lactate-admin migrate && exec uvicorn --factory lactate_api.app:create_app --host 0.0.0.0 --port 8010 --proxy-headers --forwarded-allow-ips '*' --no-access-log"]
