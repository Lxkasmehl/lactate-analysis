"""Admin commands (run inside the API container):

    lactate-admin migrate
    lactate-admin create-user --email a@b.c --name "Name" [--admin]   (password from stdin or prompt)
    lactate-admin set-password --email a@b.c
    lactate-admin import-sheet --email a@b.c --source <xlsx path or Google Sheets link> [--replace]
    lactate-admin demo-athletes --coach a@b.c [--count 6] [--remove]   (made-up athletes for the coach views)
"""
from __future__ import annotations

import argparse
import datetime as dt
import getpass
import sys
from pathlib import Path

from sqlalchemy import delete, select

from .db import get_sessionmaker
from .models import Cycle, TrainingSession, User
from .schemas import SessionIn
from .security import hash_password, password_problem
from .service import apply_session, enqueue_fit
from .settings import get_settings


def _password() -> str:
    if not sys.stdin.isatty():
        return sys.stdin.readline().rstrip("\n")
    first = getpass.getpass("Password: ")
    if getpass.getpass("Again: ") != first:
        raise SystemExit("Passwords differ.")
    return first


def migrate(url: str | None = None) -> None:
    from alembic import command
    from alembic.config import Config

    here = Path(__file__).parent / "migrations"
    cfg = Config(str(here / "alembic.ini"))
    cfg.set_main_option("script_location", str(here))
    cfg.set_main_option("sqlalchemy.url", url or get_settings().database_url)
    command.upgrade(cfg, "head")


def _user(db, email: str) -> User:
    user = db.scalar(select(User).where(User.email == email.strip().lower()))
    if user is None:
        raise SystemExit(f"No user {email}.")
    return user


def import_sheet(db, user: User, source: str, replace: bool) -> int:
    from lactate_analysis import cycles as engine_cycles, ingest, records

    path = ingest.resolve_source(source)
    sessions = records.sessions_from_frame(ingest.load(path))
    cycle_defs = engine_cycles.load_from_workbook(path) or []
    if replace:
        db.execute(delete(TrainingSession).where(TrainingSession.athlete_id == user.id))
        db.execute(delete(Cycle).where(Cycle.athlete_id == user.id))
        db.flush()
    for record in sessions:
        apply_session(db, user.id, SessionIn.model_validate(record), source="import")
    for c in cycle_defs:
        end = None if c["end_date"].year > 2200 else c["end_date"].date()
        db.add(Cycle(athlete_id=user.id, label=c["label"], start_date=c["start_date"].date(), end_date=end))
    enqueue_fit(db, user.id)
    return len(sessions)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="lactate-admin")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("migrate")
    p = sub.add_parser("create-user")
    p.add_argument("--email", required=True)
    p.add_argument("--name", default="")
    p.add_argument("--admin", action="store_true")
    p = sub.add_parser("set-password")
    p.add_argument("--email", required=True)
    p = sub.add_parser("set-admin", help="give (or with --off take away) the operator statistics page")
    p.add_argument("--email", required=True)
    p.add_argument("--off", action="store_true")
    p = sub.add_parser("import-sheet")
    p.add_argument("--email", required=True)
    p.add_argument("--source", required=True)
    p.add_argument("--replace", action="store_true", help="delete the user's sessions and cycles first")
    p = sub.add_parser("demo-athletes")
    p.add_argument("--coach", required=True)
    p.add_argument("--count", type=int, default=6)
    p.add_argument("--remove", action="store_true", help="delete this coach's demo athletes instead")
    args = parser.parse_args(argv)

    url = get_settings().database_url
    if args.cmd == "migrate":
        migrate(url)
        print("Database is up to date.")
        return 0
    with get_sessionmaker(url)() as db:
        if args.cmd == "create-user":
            password = _password()
            if problem := password_problem(password, args.email, args.name):
                raise SystemExit(problem)
            db.add(User(email=args.email.strip().lower(), display_name=args.name, is_admin=args.admin,
                        password_hash=hash_password(password), email_verified_at=dt.datetime.now(dt.timezone.utc)))
            print(f"Created {args.email}.")
        elif args.cmd == "set-password":
            user = _user(db, args.email)
            password = _password()
            if problem := password_problem(password, user.email, user.display_name):
                raise SystemExit(problem)
            user.password_hash = hash_password(password)
            print("Password changed.")
        elif args.cmd == "set-admin":
            user = _user(db, args.email)
            user.is_admin = not args.off
            print(f"{user.email} is {'now' if user.is_admin else 'no longer'} an admin.")
        elif args.cmd == "import-sheet":
            n = import_sheet(db, _user(db, args.email), args.source, args.replace)
            print(f"Imported {n} sessions; a model fit is queued.")
        elif args.cmd == "demo-athletes":
            from . import demo
            coach = _user(db, args.coach)
            if args.remove:
                print(f"Removed {demo.remove(db, coach)} demo athletes.")
            else:
                names = demo.create(db, coach, max(1, min(args.count, len(demo.PROFILES))))
                print(f"Created {', '.join(names)}; their fits are queued (a few minutes each, one after another).")
        db.commit()
    return 0


if __name__ == "__main__":
    sys.exit(main())
