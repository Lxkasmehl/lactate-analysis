"""Passwords (Argon2id) and random tokens. Tokens are stored only as SHA-256."""
from __future__ import annotations

import hashlib
import re
import secrets

from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError

_hasher = PasswordHasher()
MIN_PASSWORD_LENGTH = 12
# Verifying against this keeps the timing equal when an e-mail address is unknown.
_DUMMY_HASH = _hasher.hash("not-a-real-password")


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password_hash: str | None, password: str) -> bool:
    try:
        return _hasher.verify(password_hash or _DUMMY_HASH, password) and password_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def needs_rehash(password_hash: str) -> bool:
    return _hasher.check_needs_rehash(password_hash)


def new_token() -> str:
    return secrets.token_urlsafe(32)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# Parts anyone tries first. What is left of a password after removing them (and sequences, repeats, the person's
# own name and address) must still be long enough. Length beats character rules (NIST SP 800-63B), so no forced
# digits or symbols: "maple river candle north" is fine, "Password2026!" is not.
WEAK_PARTS = (
    "password", "passwort", "passwd", "qwerty", "qwertz", "azerty", "letmein", "welcome", "willkommen", "iloveyou",
    "admin", "login", "secret", "geheim", "lactate", "laktat", "running", "runner", "laufen", "football", "fussball",
    "monkey", "dragon", "sunshine", "princess", "master", "hello", "hallo", "summer", "sommer", "winter",
)
_SEQUENCES = ("abcdefghijklmnopqrstuvwxyz", "0123456789", "qwertyuiop", "qwertzuiop", "asdfghjkl", "yxcvbnm", "zxcvbnm")
TOO_EASY = ("Too easy to guess. Avoid your name, your e-mail, common words and runs like 1234 or abcd; "
            "a few random words in a row work well.")


def _strip_sequences(text: str) -> str:
    """Drop runs of 3+ characters that follow the alphabet, the digits or a keyboard row (either direction)."""
    out, i = [], 0
    while i < len(text):
        best = 1
        for seq in _SEQUENCES + tuple(x[::-1] for x in _SEQUENCES):
            j = i
            while j + 1 < len(text) and text[j] in seq and text[j + 1] in seq and seq.index(text[j + 1]) == seq.index(text[j]) + 1:
                j += 1
            best = max(best, j - i + 1)
        if best >= 3:
            i += best
        else:
            out.append(text[i])
            i += 1
    return "".join(out)


def password_problem(password: str, email: str = "", name: str = "") -> str | None:
    if len(password) < MIN_PASSWORD_LENGTH:
        return f"Use at least {MIN_PASSWORD_LENGTH} characters."
    if len(password) > 256:
        return "That password is too long."
    rest = password.lower()
    # The part of the address before the @ and the name; the mail provider's domain isn't personal.
    personal = re.split(r"[^a-z0-9]+", f"{email.lower().split('@')[0]} {name.lower()}")
    for part in sorted([p for p in personal if len(p) >= 3] + list(WEAK_PARTS), key=len, reverse=True):
        rest = rest.replace(part, "")
    rest = _strip_sequences(re.sub(r"(.)\1+", r"\1", rest))  # "aaaa" counts as "a"
    if len(rest) < 8 or len(set(rest)) < 5:
        return TOO_EASY
    return None
