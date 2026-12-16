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
