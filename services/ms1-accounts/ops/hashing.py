"""Hachage SHA-256 et comparaisons à temps constant."""
from __future__ import annotations

import hashlib
import hmac


def hash_string(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def constant_time_compare(a: str, b: str) -> bool:
    if not a or not b:
        return False
    try:
        return hmac.compare_digest(bytes.fromhex(a), bytes.fromhex(b))
    except (ValueError, TypeError):
        return hmac.compare_digest(a.encode("utf-8"), b.encode("utf-8"))
