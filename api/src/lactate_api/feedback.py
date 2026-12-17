"""Feedback from the app: stored here, and copied to a private GitHub project board as draft items.

Drafts in a private project are visible only to the project's members, unlike issues in this public repository.
The copy names the user only by a short id (the first characters of the account id) and, if they allowed a reply,
their name and e-mail. Delivery runs after the response; what fails is retried by the worker."""
from __future__ import annotations

import datetime as dt
import json
import logging
import re
import urllib.request
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .db import get_sessionmaker
from .deps import current_user, db_dep, settings_dep
from .models import CoachLink, Feedback, TrainingSession, User
from .settings import Settings

log = logging.getLogger("lactate.feedback")
router = APIRouter(prefix="/api", tags=["feedback"])

# Key -> label; the labels are also the option names of the board's "Category" field, if it has one.
CATEGORIES = {
    "usability": "Hard to use",
    "display": "Looks wrong",
    "unclear": "Unclear",
    "science": "Science",
    "results": "Results don't fit",
    "bug": "Bug",
    "idea": "Idea",
    "other": "Other",
}
PER_DAY = 30
MAX_ATTEMPTS = 8
GRAPHQL = "https://api.github.com/graphql"


def _now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


class ClientInfo(BaseModel):
    width: int | None = Field(default=None, ge=0, le=20000)
    height: int | None = Field(default=None, ge=0, le=20000)
    touch: bool | None = None
    theme: str | None = Field(default=None, max_length=10)
    browser: str | None = Field(default=None, max_length=300)


class FeedbackIn(BaseModel):
    category: Literal["usability", "display", "unclear", "science", "results", "bug", "idea", "other"]
    message: str = Field(min_length=3, max_length=5000)
    expected: str = Field(default="", max_length=3000)
    page: str = Field(default="", max_length=300)
    panel: str = Field(default="", max_length=200)
    client: ClientInfo | None = None
    contact_ok: bool = False


def feedback_enabled(settings: Settings, user: User) -> bool:
    """Everyone gets the feedback button, except accounts listed in LACTATE_FEEDBACK_SKIP."""
    skip = {e.strip().lower() for e in settings.feedback_skip.split(",") if e.strip()}
    return user.email.lower() not in skip


@router.get("/feedback")
def feedback_status(user: User = Depends(current_user), settings: Settings = Depends(settings_dep)):
    return {"enabled": feedback_enabled(settings, user)}


@router.post("/feedback")
def send_feedback(body: FeedbackIn, background: BackgroundTasks, user: User = Depends(current_user),
                  db: Session = Depends(db_dep), settings: Settings = Depends(settings_dep)):
    recent = db.scalar(select(func.count()).select_from(Feedback).where(
        Feedback.user_id == user.id, Feedback.created_at >= _now() - dt.timedelta(days=1)))
    if recent >= PER_DAY:
        raise HTTPException(status_code=429, detail="That's a lot of feedback for one day, thank you! Please try again tomorrow.")
    item = Feedback(user_id=user.id, category=body.category, message=body.message.strip(), expected=body.expected.strip(),
                    page=body.page, panel=body.panel, client=body.client.model_dump(exclude_none=True) if body.client else None,
                    contact_ok=body.contact_ok)
    db.add(item)
    db.commit()
    if github_configured(settings):
        background.add_task(deliver_one, settings, item.id)
    return {"ok": True}


# ---------- GitHub ----------

def github_configured(settings: Settings) -> bool:
    return bool(settings.github_token and re.fullmatch(r"[\w.-]+/\d+", settings.feedback_project or ""))


def _graphql(settings: Settings, query: str, variables: dict) -> dict:
    req = urllib.request.Request(GRAPHQL, data=json.dumps({"query": query, "variables": variables}).encode(),
                                 headers={"Authorization": f"Bearer {settings.github_token}",
                                          "Content-Type": "application/json", "User-Agent": "lactate-app"})
    with urllib.request.urlopen(req, timeout=20) as res:  # noqa: S310 - fixed https URL
        data = json.loads(res.read())
    if data.get("errors"):
        raise RuntimeError("; ".join(e.get("message", "?") for e in data["errors"]))
    return data["data"]


_PROJECT_QUERY = """
query($owner: String!, $number: Int!) {
  repositoryOwner(login: $owner) {
    ... on User { projectV2(number: $number) { ...P } }
    ... on Organization { projectV2(number: $number) { ...P } }
  }
}
fragment P on ProjectV2 {
  id
  fields(first: 50) { nodes {
    ... on ProjectV2SingleSelectField { id name options { id name } }
    ... on ProjectV2Field { id name dataType }
  } }
}
"""
_project_cache: dict[str, dict] = {}


def _project(settings: Settings) -> dict:
    """Project id and its fields by lower-case name, looked up once per process."""
    key = settings.feedback_project
    if key not in _project_cache:
        owner, number = key.split("/")
        found = (_graphql(settings, _PROJECT_QUERY, {"owner": owner, "number": int(number)}).get("repositoryOwner") or {}).get("projectV2")
        if not found:
            raise RuntimeError(f"project {key} not found or not accessible with this token")
        fields = {f["name"].lower(): f for f in found["fields"]["nodes"] if f and f.get("name")}
        _project_cache[key] = {"id": found["id"], "fields": fields}
    return _project_cache[key]


def _short(user_id: str) -> str:
    return user_id[:8]


def render(db: Session, item: Feedback) -> tuple[str, str]:
    """Title and Markdown body of the draft item."""
    user = db.get(User, item.user_id)
    label = CATEGORIES.get(item.category, item.category)
    first = item.message.strip().splitlines()[0] if item.message.strip() else ""
    # The category is a field on the board, so the title is just the start of the message.
    title = f"{first[:90]}{'…' if len(first) > 90 else ''}" or label
    sessions = db.scalar(select(func.count()).select_from(TrainingSession).where(TrainingSession.athlete_id == user.id)) or 0
    coaches = db.scalar(select(func.count()).select_from(CoachLink).where(CoachLink.coach_id == user.id,
                                                                         CoachLink.status == "active")) or 0
    # Account ids in the path (coach views) are shortened like the user's own.
    page = re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27}", lambda m: m.group(0)[:8], item.page or "")
    c = item.client or {}
    device = ", ".join(x for x in [
        f"{c['width']}×{c['height']} px" if c.get("width") else "",
        ("touch" if c.get("touch") else "mouse") if "touch" in c else "",
        f"{c['theme']} mode" if c.get("theme") else "",
    ] if x)
    lines = [item.message.strip()]
    if item.expected:
        lines += ["", "**Expected instead / other sources**", "", item.expected.strip()]
    lines += ["", "---", "",
              "| | |", "|---|---|",
              f"| Category | {label} |",
              f"| Where | `{page or '?'}`{f' · {item.panel}' if item.panel else ''} |",
              f"| User | `{_short(user.id)}` · {sessions} sessions{f' · coach of {coaches}' if coaches else ''} |",
              f"| Device | {device or '?'} |"]
    if c.get("browser"):
        lines.append(f"| Browser | {c['browser']} |")
    lines.append(f"| Sent | {item.created_at:%Y-%m-%d %H:%M} UTC |")
    lines += ["", f"Reply allowed: {user.display_name} <{user.email}>" if item.contact_ok else "No reply wanted (no contact details shared)."]
    return title, "\n".join(lines)


def _send(settings: Settings, db: Session, item: Feedback) -> None:
    project = _project(settings)
    title, body = render(db, item)
    data = _graphql(settings, """
      mutation($project: ID!, $title: String!, $body: String!) {
        addProjectV2DraftIssue(input: {projectId: $project, title: $title, body: $body}) { projectItem { id } }
      }""", {"project": project["id"], "title": title, "body": body})
    item_id = data["addProjectV2DraftIssue"]["projectItem"]["id"]
    item.github_item_id, item.sent_at, item.last_error = item_id, _now(), ""
    db.commit()
    for name, value in board_values(item).items():
        field = project["fields"].get(name)
        if field is None:
            continue
        if "options" in field:
            option = next((o for o in field["options"] if o["name"].lower() == value.lower()), None)
            if option is None:
                continue
            new_value = {"singleSelectOptionId": option["id"]}
        elif field.get("dataType") == "TEXT":
            new_value = {"text": value}
        else:
            continue
        try:
            _graphql(settings, """
              mutation($project: ID!, $item: ID!, $field: ID!, $value: ProjectV2FieldValue!) {
                updateProjectV2ItemFieldValue(input: {projectId: $project, itemId: $item, fieldId: $field,
                  value: $value}) { projectV2Item { id } }
              }""", {"project": project["id"], "item": item_id, "field": field["id"], "value": new_value})
        except Exception:  # noqa: BLE001 - the item is there; only this field stays empty
            log.exception("setting the board field %s failed", name)


def board_values(item: Feedback) -> dict[str, str]:
    """Board fields filled for a new item, by field name (lower case); fields the board doesn't have are skipped."""
    c = item.client or {}
    values = {"category": CATEGORIES.get(item.category, item.category), "status": "New",
              "reply": "Yes" if item.contact_ok else "No"}
    if "touch" in c:
        values["device"] = "Phone" if c.get("touch") else "Desktop"
    where = " · ".join(x for x in [_where(item.page), item.panel] if x)
    if where:
        values["where"] = where
    return values


def _where(page: str) -> str:
    """Page name from the path: /athletes/<id>/insights/curve -> Insights / curve (coach view)."""
    parts = [p for p in (page or "").split("/") if p]
    coach = len(parts) >= 2 and parts[0] == "athletes"
    if coach:
        parts = parts[2:]
    parts = [p for p in parts if not re.fullmatch(r"[0-9a-f-]{8,}", p)]
    name = " / ".join(parts) if parts else "overview"
    name = name[:1].upper() + name[1:]
    return f"{name} (coach view)" if coach else name


def _attempt(settings: Settings, db: Session, item: Feedback) -> bool:
    try:
        _send(settings, db, item)
        return True
    except Exception as exc:  # noqa: BLE001 - kept for the retry
        db.rollback()
        item.attempts += 1
        item.last_error = str(exc)[:1000]
        db.commit()
        log.warning("feedback %s not delivered: %s", item.id, exc)
        _project_cache.pop(settings.feedback_project, None)
        return False


def deliver_one(settings: Settings, feedback_id: str) -> None:
    """Background task after a POST; never raises."""
    with get_sessionmaker(settings.database_url)() as db:
        item = db.get(Feedback, feedback_id)
        if item is not None and item.sent_at is None:
            _attempt(settings, db, item)


def deliver_pending(settings: Settings, limit: int = 20) -> int:
    """Retry undelivered feedback (worker). Returns how many were delivered."""
    if not github_configured(settings):
        return 0
    delivered = 0
    with get_sessionmaker(settings.database_url)() as db:
        items = db.scalars(select(Feedback).where(Feedback.sent_at.is_(None), Feedback.attempts < MAX_ATTEMPTS)
                           .order_by(Feedback.created_at).limit(limit)).all()
        for item in items:
            if not _attempt(settings, db, item):
                break  # GitHub or the token is having trouble: try again later
            delivered += 1
    return delivered


def remove_copies(settings: Settings, item_ids: list[str]) -> None:
    """Delete draft items from the board (account deletion); never raises."""
    if not github_configured(settings):
        return
    try:
        project = _project(settings)
        for item_id in item_ids:
            _graphql(settings, """
              mutation($project: ID!, $item: ID!) {
                deleteProjectV2Item(input: {projectId: $project, itemId: $item}) { deletedItemId }
              }""", {"project": project["id"], "item": item_id})
    except Exception:  # noqa: BLE001
        log.exception("removing feedback copies from GitHub failed: %s", item_ids)
