"""Model worker: takes queued fits from the model_runs table, one at a time.

A fit takes a few minutes of CPU, so it runs outside the API process. Runs with
the same input as the last finished one reuse its result."""
from __future__ import annotations

import datetime as dt
import logging
import math
import os
import signal
import threading
import time
import traceback

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from .db import get_sessionmaker
from .models import ModelRun
from .service import analysis_input
from .settings import get_settings

log = logging.getLogger("lactate.worker")
IDLE_SECONDS = 5
HEARTBEAT_SECONDS = 30
STALE_AFTER = dt.timedelta(minutes=20)
FEEDBACK_RETRY_SECONDS = 600
GARMIN_SYNC_SECONDS = 6 * 3600
SEED = 0


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def _fail_stale(db: Session) -> None:
    db.execute(update(ModelRun).where(ModelRun.status == "running", ModelRun.heartbeat_at < _now() - STALE_AFTER)
               .values(status="failed", finished_at=_now(), error="The worker stopped during this fit."))
    db.commit()


def requeue_interrupted(db: Session) -> int:
    """At start (there is one worker): fits still marked running were stopped by a restart or deploy. Mark them
    superseded, not failed (nothing went wrong with the data), and queue the athlete again."""
    from .service import enqueue_fit
    runs = db.scalars(select(ModelRun).where(ModelRun.status == "running")).all()
    for run in runs:
        run.status, run.finished_at, run.error = "superseded", _now(), "Stopped by a restart; the fit runs again."
    db.flush()
    for athlete_id in {r.athlete_id for r in runs}:
        enqueue_fit(db, athlete_id)
    db.commit()
    return len(runs)


def _claim(db: Session) -> ModelRun | None:
    query = select(ModelRun).where(ModelRun.status == "queued").order_by(ModelRun.created_at).limit(1)
    if db.bind.dialect.name == "postgresql":
        query = query.with_for_update(skip_locked=True)
    run = db.scalar(query)
    if run is None:
        db.rollback()
        return None
    run.status, run.started_at, run.heartbeat_at = "running", _now(), _now()
    db.commit()
    return run


def _heartbeat(url: str, run_id: str, stop: threading.Event) -> None:
    while not stop.wait(HEARTBEAT_SECONDS):
        with get_sessionmaker(url)() as db:
            db.execute(update(ModelRun).where(ModelRun.id == run_id).values(heartbeat_at=_now()))
            db.commit()


def finite(value):
    """Postgres JSON has no NaN/Infinity: replace them with null."""
    if isinstance(value, float):
        return value if math.isfinite(value) else None
    if isinstance(value, dict):
        return {k: finite(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [finite(v) for v in value]
    return value


def analyze(records: list[dict], cycles: list[dict]) -> dict:
    from lactate_analysis import pipeline, records as engine_records

    frame = engine_records.frame_from_sessions(records)
    if frame.empty:
        raise ValueError("No lactate measurements yet.")
    from lactate_analysis.fitness_model import MODEL_VERSION
    return {**finite(pipeline.analyze(frame, cycles, seed=SEED)), "model_version": MODEL_VERSION}


def process(url: str, run: ModelRun) -> None:
    db = get_sessionmaker(url)()
    stop = threading.Event()
    beat = threading.Thread(target=_heartbeat, args=(url, run.id, stop), daemon=True)
    beat.start()
    try:
        run = db.get(ModelRun, run.id)
        records, cycles, digest = analysis_input(db, run.athlete_id)
        run.input_hash = digest
        previous = db.scalar(select(ModelRun).where(ModelRun.athlete_id == run.athlete_id, ModelRun.status == "done",
                                                    ModelRun.input_hash == digest)
                             .order_by(ModelRun.finished_at.desc()).limit(1))
        if previous is not None:
            run.summary = previous.summary
            log.info("run %s: input unchanged, reused %s", run.id, previous.id)
        else:
            # Don't hold the run's row (input_hash) for the whole fit: the heartbeat and other writers would wait.
            db.commit()
            started = time.monotonic()
            run.summary = analyze(records, cycles)
            log.info("run %s: fitted in %.0f s", run.id, time.monotonic() - started)
        run.status, run.finished_at = "done", _now()
        db.commit()
    except Exception as exc:  # noqa: BLE001 - a failed fit must not stop the worker
        db.rollback()
        log.error("run %s failed:\n%s", run.id, traceback.format_exc())
        db.execute(update(ModelRun).where(ModelRun.id == run.id)
                   .values(status="failed", finished_at=_now(), error=str(exc)[:2000] or type(exc).__name__))
        db.commit()
    finally:
        stop.set()
        db.close()


def garmin_sync(url: str, settings) -> None:
    """Running per day from the Garmin bridge for the one configured account (history once, then two weeks)."""
    import httpx
    from sqlalchemy import func

    from . import training
    from .models import User

    if not (settings.garmin_url and settings.garmin_athlete):
        return
    with get_sessionmaker(url)() as db:
        user = db.scalar(select(User).where(func.lower(User.email) == settings.garmin_athlete.strip().lower()))
        if user is None:
            log.warning("garmin sync: no account for the configured e-mail")
            return

        def fetch(start: dt.date, end: dt.date) -> list[dict]:
            r = httpx.get(f"{settings.garmin_url.rstrip('/')}/activities",
                          params={"date": start.isoformat(), "end": end.isoformat()}, timeout=120)
            r.raise_for_status()
            return r.json()["activities"]

        stored = training.sync(db, user.id, fetch, pause=lambda: time.sleep(2))
        log.info("garmin sync: %d days with running", stored)


def run_once(url: str) -> bool:
    """Process one queued run; False when there was none."""
    with get_sessionmaker(url)() as db:
        _fail_stale(db)
        run = _claim(db)
    if run is None:
        return False
    process(url, run)
    return True


def main() -> None:
    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(name)s %(message)s")
    url = get_settings().database_url
    stopping = threading.Event()
    for sig in (signal.SIGTERM, signal.SIGINT):
        signal.signal(sig, lambda *_: stopping.set())
    log.info("worker started")
    try:
        with get_sessionmaker(url)() as db:
            n = requeue_interrupted(db)
        if n:
            log.info("%d fits were stopped by a restart; queued again", n)
    except Exception:  # noqa: BLE001
        log.exception("requeueing interrupted fits failed")
    try:
        from .service import enqueue_outdated
        with get_sessionmaker(url)() as db:
            n = enqueue_outdated(db)
            db.commit()
        if n:
            log.info("queued %d fits made by an older model version", n)
    except Exception:  # noqa: BLE001
        log.exception("checking model versions failed")
    last_feedback = 0.0
    last_garmin = 0.0
    while not stopping.is_set():
        if time.monotonic() - last_garmin > GARMIN_SYNC_SECONDS or last_garmin == 0.0:
            last_garmin = time.monotonic()
            try:
                garmin_sync(url, get_settings())
            except Exception:  # noqa: BLE001 - Garmin down must not stop the fits
                log.exception("garmin sync failed")
        if time.monotonic() - last_feedback > FEEDBACK_RETRY_SECONDS:
            last_feedback = time.monotonic()
            try:
                from .feedback import deliver_pending
                deliver_pending(get_settings())
            except Exception:  # noqa: BLE001
                log.exception("feedback retry failed")
        try:
            busy = run_once(url)
        except Exception:  # noqa: BLE001 - e.g. database restarting
            log.exception("worker loop error")
            busy = False
        if not busy:
            stopping.wait(IDLE_SECONDS)


if __name__ == "__main__":
    main()
