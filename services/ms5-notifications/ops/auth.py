"""Authentification JWT RS256 pour les endpoints /api/notifications."""
from __future__ import annotations

import logging
import os
from functools import wraps
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.conf import settings
from django.http import JsonResponse

logger = logging.getLogger(__name__)

_cached_public_key: str | None = None


def _load_public_key() -> str:
    global _cached_public_key
    if _cached_public_key:
        return _cached_public_key

    env_key = os.environ.get("JWT_PUBLIC_KEY", "").replace("\\n", "\n") or getattr(
        settings, "JWT_PUBLIC_KEY", ""
    )
    if env_key.strip():
        _cached_public_key = env_key
        return _cached_public_key

    configured_path = os.environ.get("JWT_PUBLIC_KEY_PATH", "") or getattr(
        settings, "JWT_PUBLIC_KEY_PATH", ""
    )
    if configured_path:
        candidates = [
            Path(configured_path).resolve(),
            (Path(settings.BASE_DIR) / configured_path).resolve(),
            (Path.cwd() / configured_path).resolve(),
        ]
        for candidate in candidates:
            if candidate.is_file():
                _cached_public_key = candidate.read_text(encoding="utf-8")
                return _cached_public_key
        raise RuntimeError(f"[MS5-Auth] Clé publique JWT introuvable : {configured_path}")

    if not settings.DEBUG and not settings.IS_TEST:
        raise RuntimeError(
            "[MS5-Auth] JWT_PUBLIC_KEY ou JWT_PUBLIC_KEY_PATH est obligatoire en production."
        )

    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    _cached_public_key = (
        private_key.public_key()
        .public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        .decode("utf-8")
    )
    logger.warning(
        "[MS5-Auth] Aucune clé publique JWT configurée : paire éphémère générée (dev/test uniquement)."
    )
    return _cached_public_key


def reset_public_key_cache() -> None:
    global _cached_public_key
    _cached_public_key = None


def require_auth(view_func):
    """Valide le Bearer JWT RS256 et attache request.auth_user = {'sub': ...}."""

    @wraps(view_func)
    def _wrapped(self, request, *args, **kwargs):
        auth_header = request.headers.get("Authorization") or request.META.get(
            "HTTP_AUTHORIZATION", ""
        )
        if not auth_header.startswith("Bearer "):
            return JsonResponse(
                {
                    "error": {
                        "code": "UNAUTHORIZED",
                        "message": "Jeton d'authentification manquant ou invalide.",
                    }
                },
                status=401,
            )

        token = auth_header[7:].strip()
        if not token:
            return JsonResponse(
                {
                    "error": {
                        "code": "UNAUTHORIZED",
                        "message": "Jeton d'authentification manquant.",
                    }
                },
                status=401,
            )

        try:
            public_key = _load_public_key()
            payload = jwt.decode(token, public_key, algorithms=["RS256"])
        except jwt.PyJWTError:
            return JsonResponse(
                {
                    "error": {
                        "code": "UNAUTHORIZED",
                        "message": "Jeton d'authentification invalide ou expiré.",
                    }
                },
                status=401,
            )

        if not payload.get("sub"):
            return JsonResponse(
                {
                    "error": {
                        "code": "UNAUTHORIZED",
                        "message": "Jeton d'authentification sans identifiant utilisateur.",
                    }
                },
                status=401,
            )

        request.auth_user = payload
        return view_func(self, request, *args, **kwargs)

    return _wrapped
