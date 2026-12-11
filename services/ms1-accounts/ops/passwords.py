"""Règles minimales de robustesse des mots de passe (appliquées côté serveur)."""
from __future__ import annotations

import re

from ops.errors import BadRequestError

MIN_PASSWORD_LENGTH = 8
MAX_PASSWORD_LENGTH = 128


def validate_password_strength(password, *, field: str = "Le mot de passe") -> str:
    if not isinstance(password, str) or not password:
        raise BadRequestError(f"{field} est requis.")
    if len(password) < MIN_PASSWORD_LENGTH:
        raise BadRequestError(
            f"{field} doit comporter au moins {MIN_PASSWORD_LENGTH} caractères."
        )
    if len(password) > MAX_PASSWORD_LENGTH:
        raise BadRequestError(
            f"{field} ne peut pas dépasser {MAX_PASSWORD_LENGTH} caractères."
        )
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise BadRequestError(
            f"{field} doit contenir au moins une lettre et un chiffre."
        )
    return password
