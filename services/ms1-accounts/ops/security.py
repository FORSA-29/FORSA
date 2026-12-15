"""Durcissement HTTP commun aux microservices FORSA.

* ``SecurityHeadersMiddleware`` — ajoute les en-têtes de sécurité que Django
  ne pose pas par défaut sur une API (CSP, Referrer-Policy, Permissions-Policy).
* ``OriginGuardMiddleware`` — refuse les mutations (POST/PUT/PATCH/DELETE)
  dont l'``Origin`` n'est pas de confiance. Complète `SameSite` sur les cookies
  de session contre le CSRF.
"""
from __future__ import annotations

from django.conf import settings
from django.http import JsonResponse

SAFE_METHODS = {"GET", "HEAD", "OPTIONS", "TRACE"}


class SecurityHeadersMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        headers = {
            "X-Content-Type-Options": "nosniff",
            "X-Frame-Options": "DENY",
            "Referrer-Policy": "no-referrer",
            "Permissions-Policy": "geolocation=(), camera=(), microphone=()",
            # Une API ne doit jamais être encadrée ni interprétée comme du HTML.
            "Content-Security-Policy": (
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
            ),
        }
        for name, value in headers.items():
            if not response.has_header(name):
                response[name] = value
        return response


def _allowed_origins() -> set[str]:
    origins: set[str] = set()
    for setting_name in ("CORS_ALLOWED_ORIGINS", "CSRF_TRUSTED_ORIGINS"):
        values = getattr(settings, setting_name, None) or []
        origins.update(str(value).rstrip("/") for value in values)
    return origins


def _request_origin(request) -> str:
    scheme = "https" if request.is_secure() else "http"
    return f"{scheme}://{request.get_host()}"


def _is_local_origin(origin: str) -> bool:
    """Origines de développement (PC, téléphone sur le LAN, localhost)."""
    try:
        from urllib.parse import urlparse

        host = (urlparse(origin).hostname or "").lower()
    except ValueError:
        return False
    if not host:
        return False
    if host in {"localhost", "127.0.0.1", "::1", "0.0.0.0"}:
        return True
    parts = host.split(".")
    if len(parts) == 4 and all(part.isdigit() and 0 <= int(part) <= 255 for part in parts):
        first, second = int(parts[0]), int(parts[1])
        # 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16
        return first == 10 or (first == 172 and 16 <= second <= 31) or (
            first == 192 and second == 168
        )
    return False


class OriginGuardMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if request.method not in SAFE_METHODS:
            origin = request.headers.get("Origin")
            # Pas d'Origin = client non navigateur (app mobile, curl, service
            # interne) : l'authentification par Bearer reste la barrière.
            if origin:
                normalized = origin.rstrip("/")
                trusted = (
                    normalized == _request_origin(request)
                    or normalized in _allowed_origins()
                    or _is_local_origin(normalized)
                )
                # En développement, le téléphone accède au PC via son IP LAN :
                # on ne bloque pas les origines locales (cookies SameSite
                # protègent déjà la session).
                if not trusted and not getattr(settings, "DEBUG", False):
                    return JsonResponse(
                        {
                            "error": {
                                "code": "ORIGIN_FORBIDDEN",
                                "message": "Origine de la requête non autorisée.",
                            }
                        },
                        status=403,
                    )
        return self.get_response(request)
