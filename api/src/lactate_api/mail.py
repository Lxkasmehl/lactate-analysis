"""Sending mail over SMTP (LACTATE_SMTP_URL), in a background task so requests don't wait.

LACTATE_SMTP_URL "memory://" only collects mails in `outbox` (tests), "log://" prints them (local development)."""
from __future__ import annotations

import logging
import smtplib
import ssl
from email.message import EmailMessage
from urllib.parse import unquote, urlparse

from .settings import Settings

log = logging.getLogger("lactate.mail")
outbox: list[EmailMessage] = []


def build(settings: Settings, to: str, subject: str, body: str) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = settings.mail_from
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(body + "\n\n-- \nLactate · https://" + settings.domain + "\n")
    return msg


def send(settings: Settings, to: str, subject: str, body: str) -> None:
    """Never raises (runs after the response); failures are logged."""
    if not settings.mail_configured:
        log.warning("mail not configured, not sent: %s", subject)
        return
    msg = build(settings, to, subject, body)
    url = urlparse(settings.smtp_url)
    if url.scheme == "memory":
        outbox.append(msg)
        return
    if url.scheme == "log":  # local development: print instead of sending
        log.warning("mail to %s: %s\n%s", to, subject, msg.get_content())
        return
    try:
        if url.scheme == "smtps":
            server = smtplib.SMTP_SSL(url.hostname, url.port or 465, timeout=20, context=ssl.create_default_context())
        else:
            server = smtplib.SMTP(url.hostname, url.port or 587, timeout=20)
            server.starttls(context=ssl.create_default_context())
        with server:
            if url.username:
                server.login(unquote(url.username), unquote(url.password or ""))
            server.send_message(msg)
    except Exception:  # noqa: BLE001
        log.exception("sending mail failed: %s", subject)
