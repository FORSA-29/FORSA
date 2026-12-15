"""Sessions FORSA en cookies ``HttpOnly``.

Le frontend ne doit **jamais** garder les jetons dans ``localStorage`` : un
script injecté (XSS) pourrait les lire et rejouer une session complète.
Les jetons sont donc déposés par MS1 dans des cookies ``HttpOnly`` :

* ``forsa_access``  — JWT d'accès, ``Path=/``, ``SameSite=Lax`` ;
* ``forsa_refresh`` — refresh token rotatif, ``Path=/api/auth``,
  ``SameSite=Strict`` (jamais envoyé par une requête intersite).

Les réponses JSON continuent de contenir les jetons pour les clients non
navigateur (téléphone/tests), mais le SPA ne les persiste plus.
"""
from __future__ import annotations

from django.conf import settings
from django.http import HttpRequest, HttpResponse

ACCESS_COOKIE = "forsa_access"
REFRESH_COOKIE = "forsa_refresh"
ACCESS_COOKIE_PATH = "/"
REFRESH_COOKIE_PATH = "/api/auth"


def _is_secure(request: HttpRequest | None) -> bool:
    """``Secure`` uniquement si la requête arrive réellement en HTTPS.

    On ne se base pas sur ``SESSION_COOKIE_SECURE`` : en local la stack tourne
    en ``DJANGO_ENV=production`` derrière Vite en HTTP, et un cookie ``Secure``
    serait alors rejeté par le navigateur (connexion impossible).
    Derrière Traefik, ``request.is_secure()`` lit ``X-Forwarded-Proto``.
    """
    return bool(request is not None and request.is_secure())


def attach_auth_cookies(
    response: HttpResponse,
    session: dict,
    request: HttpRequest | None = None,
) -> HttpResponse:
    """Pose les cookies de session sur une réponse d'authentification."""
    access_token = session.get("accessToken")
    if isinstance(access_token, str) and access_token:
        response.set_cookie(
            ACCESS_COOKIE,
            access_token,
            max_age=int(session.get("expiresIn") or 900),
            path=ACCESS_COOKIE_PATH,
            secure=_is_secure(request),
            httponly=True,
            samesite="Lax",
        )

    refresh_token = session.get("refreshToken")
    if isinstance(refresh_token, str) and refresh_token:
        response.set_cookie(
            REFRESH_COOKIE,
            refresh_token,
            max_age=int(getattr(settings, "JWT_REFRESH_TTL_SECONDS", 30 * 24 * 3600)),
            path=REFRESH_COOKIE_PATH,
            secure=_is_secure(request),
            httponly=True,
            samesite="Strict",
        )
    return response


def clear_auth_cookies(response: HttpResponse) -> HttpResponse:
    """Supprime les cookies de session (déconnexion, révocation)."""
    response.delete_cookie(ACCESS_COOKIE, path=ACCESS_COOKIE_PATH)
    response.delete_cookie(REFRESH_COOKIE, path=REFRESH_COOKIE_PATH)
    return response


def read_refresh_cookie(request: HttpRequest) -> str | None:
    raw = request.COOKIES.get(REFRESH_COOKIE)
    return raw if isinstance(raw, str) and raw else None
