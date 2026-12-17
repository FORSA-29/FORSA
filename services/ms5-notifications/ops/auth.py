"""Authentification JWT RS256 pour les endpoints /api/notifications."""
from __future__ import annotations

import json
import logging
import os
import urllib.error
import urllib.request
from functools import wraps
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.conf import settings
from django.http import JsonResponse

logger = logging.getLogger(__name__)

_cached_public_key: str | None = None


def _validate_rsa_public_key(pem: str) -> str | None:
    try:
        loaded = serialization.load_pem_public_key(pem.encode("utf-8"))
    except (ValueError, TypeError):
        return None
    if not isinstance(loaded, rsa.RSAPublicKey):
        return None
    return pem


def _fetch_public_key_from_ms1(url: str) -> str | None:
    """Récupère la clé publique du signataire MS1 (même mécanisme que MS4).

    Accepte un corps PEM brut ou un JSON ``{"publicKey": "-----BEGIN…"}``.
    """
    timeout = max(
        0.5, float(getattr(settings, "MS1_KEY_FETCH_TIMEOUT_SECONDS", 5) or 5)
    )
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json, text/plain",
            "User-Agent": "FORSA-Service/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        if getattr(resp, "status", 200) != 200:
            logger.warning("[MS5-Auth] Endpoint clé publique MS1 : HTTP non-200.")
            return None
        raw_text = resp.read().decode("utf-8", errors="replace").strip()

    candidate: str | None = None
    if raw_text.startswith("{"):
        try:
            payload = json.loads(raw_text)
        except json.JSONDecodeError:
            logger.warning("[MS5-Auth] Réponse clé publique MS1 : JSON invalide.")
            return None
        if isinstance(payload, dict):
            raw_val = payload.get("publicKey") or payload.get("key")
            if isinstance(raw_val, str):
                candidate = raw_val
    else:
        candidate = raw_text

    if not candidate or "BEGIN PUBLIC KEY" not in candidate:
        logger.warning("[MS5-Auth] Réponse clé publique MS1 sans PEM exploitable.")
        return None
    return _validate_rsa_public_key(candidate.replace("\\n", "\n").strip())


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

    # URL explicite MS1 : prioritaire sur un fichier local, car elle provient
    # toujours du signataire réel des tokens (impossible de vérifier avec la
    # clé d'une autre copie/clone du dépôt).
    configured_url = (
        os.environ.get("MS1_PUBLIC_KEY_URL", "")
        or getattr(settings, "MS1_PUBLIC_KEY_URL", "")
        or ""
    ).strip()
    if configured_url:
        candidate_urls = [u.strip() for u in configured_url.split(",") if u.strip()]
        on_railway = bool(
            os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_PROJECT_ID")
        )
        fallbacks = (
            (
                "https://ms1-accounts-production-38008782.up.railway.app/api/auth/public-key",
                "http://ms1-accounts.railway.internal:3001/api/auth/public-key",
            )
            if on_railway
            else (
                "http://ms1-accounts-1:3001/api/auth/public-key",
                "http://ms1-accounts-2:3001/api/auth/public-key",
                "http://host.docker.internal:3001/api/auth/public-key",
            )
        )
        for fallback in fallbacks:
            if fallback not in candidate_urls:
                candidate_urls.append(fallback)
        fetched = None
        for target_url in candidate_urls:
            try:
                fetched = _fetch_public_key_from_ms1(target_url)
            except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
                logger.warning(
                    "[MS5-Auth] Récupération clé publique MS1 impossible (%s) : %s",
                    target_url,
                    exc,
                )
                continue
            if fetched:
                _cached_public_key = fetched
                logger.info("[MS5-Auth] Clé publique RS256 récupérée depuis %s.", target_url)
                return _cached_public_key
        logger.warning(
            "[MS5-Auth] Clé publique MS1 non récupérée, repli sur la configuration locale."
        )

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

    if not configured_url and not settings.DEBUG and not settings.IS_TEST:
        raise RuntimeError(
            "[MS5-Auth] JWT_PUBLIC_KEY, JWT_PUBLIC_KEY_PATH ou MS1_PUBLIC_KEY_URL "
            "est obligatoire en production."
        )

    if configured_url:
        # Ni clé inline ni fichier : l'URL MS1 est la seule source configurée
        # et elle n'a rien renvoyé. Ne surtout pas générer une paire éphémère
        # (elle rejetterait tous les vrais tokens) : échouer franchement,
        # le prochain appel retentera la récupération auprès de MS1.
        raise RuntimeError(
            "[MS5-Auth] Clé publique MS1 injoignable via MS1_PUBLIC_KEY_URL "
            f"({configured_url}) et aucune clé locale configurée."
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
        token = auth_header[7:].strip() if auth_header.startswith("Bearer ") else ""
        if not token:
            # SPA : le jeton vient du cookie HttpOnly posé par MS1 (illisible
            # par un script injecté, contrairement à l'ancien localStorage).
            token = (request.COOKIES.get("forsa_access") or "").strip()
        if not token:
            return JsonResponse(
                {
                    "error": {
                        "code": "UNAUTHORIZED",
                        "message": "Jeton d'authentification manquant ou invalide.",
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
