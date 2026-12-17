"""Configuration from environment variables (set in the server's compose .env)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field


def _bool(name: str, default: bool) -> bool:
    value = os.environ.get(name)
    return default if value is None else value.strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    database_url: str = field(default_factory=lambda: os.environ.get("LACTATE_DB_URL", "sqlite:///./lactate-dev.db"))
    # Public host name; passkeys (WebAuthn) are bound to it.
    domain: str = field(default_factory=lambda: os.environ.get("LACTATE_DOMAIN", "localhost"))
    origin: str = field(default_factory=lambda: os.environ.get("LACTATE_ORIGIN", ""))
    # Secure cookies need HTTPS; off only for local development.
    secure_cookies: bool = field(default_factory=lambda: _bool("LACTATE_SECURE_COOKIES", True))
    # Token other services in the Docker network use for /internal/* (hash of it, sha256 hex).
    internal_token_hash: str = field(default_factory=lambda: os.environ.get("LACTATE_INTERNAL_TOKEN_HASH", ""))
    static_dir: str = field(default_factory=lambda: os.environ.get("LACTATE_STATIC_DIR", ""))
    session_days: int = 90
    # Mail: smtp[s]://user:password@host:port; without it no mail is sent and nobody can register.
    smtp_url: str = field(default_factory=lambda: os.environ.get("LACTATE_SMTP_URL", ""))
    mail_from: str = field(default_factory=lambda: os.environ.get("LACTATE_MAIL_FROM", ""))
    mail_provider: str = field(default_factory=lambda: os.environ.get("LACTATE_MAIL_PROVIDER", ""))
    # Who runs the app (imprint, privacy policy). Address lines separated by "|".
    operator_name: str = field(default_factory=lambda: os.environ.get("LACTATE_OPERATOR_NAME", ""))
    operator_address: str = field(default_factory=lambda: os.environ.get("LACTATE_OPERATOR_ADDRESS", ""))
    operator_email: str = field(default_factory=lambda: os.environ.get("LACTATE_OPERATOR_EMAIL", ""))
    registration_enabled: bool = field(default_factory=lambda: _bool("LACTATE_REGISTRATION", False))
    # Watch data from a Garmin bridge service in the same network (the operator's own account only): base URL and the
    # e-mail of the app account the data belong to. Without both, nothing is fetched.
    garmin_url: str = field(default_factory=lambda: os.environ.get("LACTATE_GARMIN_URL", ""))
    garmin_athlete: str = field(default_factory=lambda: os.environ.get("LACTATE_GARMIN_ATHLETE", ""))
    # Strava connection: without a client id the app says it is still pending. Strava limits new apps to a few athletes.
    strava_client_id: str = field(default_factory=lambda: os.environ.get("LACTATE_STRAVA_CLIENT_ID", ""))
    strava_capacity: int = field(default_factory=lambda: int(os.environ.get("LACTATE_STRAVA_CAPACITY", "10") or 10))
    # Feedback goes to a (private) GitHub project board as draft items: "owner/number" of the project and a token
    # that may write to it (classic token with the "project" scope). Without them feedback is only stored here.
    github_token: str = field(default_factory=lambda: os.environ.get("LACTATE_GITHUB_TOKEN", ""))
    feedback_project: str = field(default_factory=lambda: os.environ.get("LACTATE_FEEDBACK_PROJECT", ""))
    # Accounts that see no feedback button (comma-separated e-mails), besides the operator's address.
    feedback_skip: str = field(default_factory=lambda: os.environ.get("LACTATE_FEEDBACK_SKIP", ""))

    @property
    def mail_configured(self) -> bool:
        return bool(self.smtp_url and self.mail_from)

    @property
    def operator_configured(self) -> bool:
        # The postal address is optional: without it the imprint page only shows name and e-mail.
        return bool(self.operator_name and self.operator_email)

    @property
    def registration_open(self) -> bool:
        """Strangers may sign up only when confirmation mails work and an operator contact is set."""
        return self.registration_enabled and self.mail_configured and self.operator_configured

    @property
    def rp_id(self) -> str:
        return self.domain.split(":")[0]

    @property
    def expected_origin(self) -> str:
        if self.origin:
            return self.origin
        return f"http://{self.domain}" if self.rp_id == "localhost" else f"https://{self.domain}"


def get_settings() -> Settings:
    return Settings()
