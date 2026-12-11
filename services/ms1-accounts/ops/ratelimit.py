"""Limitation de débit en mémoire (fenêtre glissante fixe) pour les endpoints sensibles.

Le compteur est local au processus : avec plusieurs workers/instances, la limite
effective est multipliée par le nombre de processus. C'est suffisant pour arrêter
le bourrage d'identifiants et l'envoi massif d'e-mails ; pour une limite globale
stricte, brancher un backend Redis/DB.
"""
from __future__ import annotations

import threading
import time
from collections import OrderedDict

from ops.errors import RateLimitError

_MAX_ENTRIES = 20_000

_windows: "OrderedDict[str, tuple[int, float]]" = OrderedDict()
_lock = threading.Lock()


def enforce(
    scope: str,
    identifier: str | None,
    *,
    limit: int,
    window_seconds: int,
    message: str | None = None,
) -> None:
    """Incrémente le compteur et lève ``RateLimitError`` au-delà de ``limit``."""
    if limit <= 0:
        return
    key = f"{scope}:{identifier or 'unknown'}"
    now = time.time()

    with _lock:
        hits, reset_at = _windows.get(key, (0, now))
        if reset_at <= now:
            hits, reset_at = 0, now + window_seconds
        hits += 1
        _windows[key] = (hits, reset_at)
        _windows.move_to_end(key)
        while len(_windows) > _MAX_ENTRIES:
            _windows.popitem(last=False)

    if hits > limit:
        retry_after = max(1, int(reset_at - now))
        raise RateLimitError(
            message or "Trop de tentatives. Veuillez patienter avant de réessayer.",
            headers={"Retry-After": str(retry_after)},
        )


def reset(scope: str, identifier: str | None) -> None:
    """Réinitialise un compteur (utile après une connexion réussie)."""
    with _lock:
        _windows.pop(f"{scope}:{identifier or 'unknown'}", None)
