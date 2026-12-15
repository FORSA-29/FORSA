"""
Centralized HTTP client and session-based JWT management for FORSA microservices.

Tokens (accessToken + refreshToken) are kept strictly inside Django's server-side
session and never exposed to browser JavaScript or localStorage.
"""

from __future__ import annotations

import logging
from typing import Any
from django.conf import settings
from django.http import HttpRequest
import requests

logger = logging.getLogger(__name__)

SESSION_ACCESS_TOKEN = 'forsa_access_token'
SESSION_REFRESH_TOKEN = 'forsa_refresh_token'
SESSION_USER = 'forsa_user'
SESSION_LOCATION = 'forsa_location'

DEFAULT_LOCATION = {
    'lat': 36.7725,
    'lng': 3.0588,
    'label': 'Alger Centre, Alger',
}


class ApiClientError(Exception):
    """Raised when a FORSA backend microservice returns an error or is unreachable."""

    def __init__(
        self,
        message: str,
        status_code: int = 500,
        code: str = 'API_ERROR',
        details: Any = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.code = code
        self.details = details


def get_session_user(request: HttpRequest) -> dict[str, Any] | None:
    """Return the authenticated user dictionary stored in the Django session."""
    user = request.session.get(SESSION_USER)
    return user if isinstance(user, dict) else None


def set_session_auth(
    request: HttpRequest,
    access_token: str,
    refresh_token: str,
    user: dict[str, Any],
) -> None:
    """Store authentication tokens and normalized user metadata in the session."""
    normalized = dict(user or {})
    shop = normalized.get('shop')
    if isinstance(shop, dict):
        normalized.setdefault('shopId', shop.get('id'))
        normalized.setdefault('shopStatus', shop.get('status'))

    request.session[SESSION_ACCESS_TOKEN] = access_token
    request.session[SESSION_REFRESH_TOKEN] = refresh_token
    request.session[SESSION_USER] = normalized
    request.session.modified = True


def clear_session_auth(request: HttpRequest) -> None:
    """Remove all FORSA authentication state from the Django session."""
    for key in (SESSION_ACCESS_TOKEN, SESSION_REFRESH_TOKEN, SESSION_USER):
        request.session.pop(key, None)
    request.session.modified = True


def get_user_location(request: HttpRequest) -> dict[str, Any]:
    """Return the user's selected geographic location from session or default."""
    loc = request.session.get(SESSION_LOCATION)
    if (
        isinstance(loc, dict)
        and isinstance(loc.get('lat'), (int, float))
        and isinstance(loc.get('lng'), (int, float))
    ):
        return loc
    return dict(DEFAULT_LOCATION)


def set_user_location(
    request: HttpRequest,
    lat: float,
    lng: float,
    label: str,
) -> dict[str, Any]:
    """Persist the user's selected location in the Django session."""
    loc = {
        'lat': float(lat),
        'lng': float(lng),
        'label': (label or 'Position personnalisée').strip()[:120],
    }
    request.session[SESSION_LOCATION] = loc
    request.session.modified = True
    return loc


def _service_url(service: str, path: str) -> str:
    base = settings.FORSA_SERVICES.get(service)
    if not base:
        raise ValueError(f'Unknown FORSA service key: {service}')
    normalized_path = path if path.startswith('/') else f'/{path}'
    return f'{base}{normalized_path}'


def _extract_error(response: requests.Response) -> tuple[str, str, Any]:
    fallback = f'Erreur du service (HTTP {response.status_code}).'
    try:
        payload = response.json()
    except ValueError:
        return fallback, f'HTTP_{response.status_code}', None

    if isinstance(payload, dict):
        err = payload.get('error')
        if isinstance(err, dict):
            return (
                str(err.get('message') or fallback),
                str(err.get('code') or f'HTTP_{response.status_code}'),
                err.get('details'),
            )
        if isinstance(payload.get('message'), str):
            return payload['message'], f'HTTP_{response.status_code}', None

    return fallback, f'HTTP_{response.status_code}', None


def refresh_access_token(request: HttpRequest) -> str | None:
    """Use the session refreshToken to rotate tokens with MS1."""
    refresh_token = request.session.get(SESSION_REFRESH_TOKEN)
    if not refresh_token:
        clear_session_auth(request)
        return None

    url = _service_url('ms1', '/api/auth/refresh')
    try:
        response = requests.post(
            url,
            json={'refreshToken': refresh_token},
            timeout=settings.FORSA_API_TIMEOUT,
        )
    except requests.RequestException as exc:
        logger.warning('Token refresh failed due to network error: %s', exc)
        return None

    if not response.ok:
        clear_session_auth(request)
        return None

    try:
        data = response.json()
    except ValueError:
        clear_session_auth(request)
        return None

    new_access = data.get('accessToken')
    new_refresh = data.get('refreshToken')
    if not new_access:
        clear_session_auth(request)
        return None

    request.session[SESSION_ACCESS_TOKEN] = new_access
    if new_refresh:
        request.session[SESSION_REFRESH_TOKEN] = new_refresh
    request.session.modified = True
    return new_access


def _perform_http_request(
    service: str,
    method: str,
    path: str,
    request: HttpRequest | None = None,
    params: dict[str, Any] | None = None,
    json_data: Any = None,
    data: Any = None,
    files: Any = None,
    timeout: float | None = None,
) -> requests.Response:
    url = _service_url(service, path)
    request_timeout = timeout or settings.FORSA_API_TIMEOUT

    def _send(token: str | None) -> requests.Response:
        headers: dict[str, str] = {}
        if token:
            headers['Authorization'] = f'Bearer {token}'
        return requests.request(
            method=method.upper(),
            url=url,
            params=params,
            json=json_data,
            data=data,
            files=files,
            headers=headers,
            timeout=request_timeout,
        )

    token = request.session.get(SESSION_ACCESS_TOKEN) if request is not None else None

    try:
        response = _send(token)
        if response.status_code == 401 and request is not None and request.session.get(SESSION_REFRESH_TOKEN):
            new_token = refresh_access_token(request)
            if new_token:
                response = _send(new_token)
        return response
    except requests.Timeout as exc:
        raise ApiClientError(
            message=f'Le service {service.upper()} met trop de temps à répondre.',
            status_code=504,
            code='GATEWAY_TIMEOUT',
        ) from exc
    except requests.RequestException as exc:
        raise ApiClientError(
            message=f'Impossible de joindre le service {service.upper()}. Vérifiez qu’il est démarré.',
            status_code=503,
            code='SERVICE_UNAVAILABLE',
        ) from exc


def api_request(
    service: str,
    method: str,
    path: str,
    request: HttpRequest | None = None,
    params: dict[str, Any] | None = None,
    json_data: Any = None,
    data: Any = None,
    files: Any = None,
    timeout: float | None = None,
) -> Any:
    """Call a FORSA microservice JSON API and return decoded JSON (or None for 204)."""
    response = _perform_http_request(
        service=service,
        method=method,
        path=path,
        request=request,
        params=params,
        json_data=json_data,
        data=data,
        files=files,
        timeout=timeout,
    )

    if not response.ok:
        message, code, details = _extract_error(response)
        raise ApiClientError(
            message=message,
            status_code=response.status_code,
            code=code,
            details=details,
        )

    if response.status_code == 204 or not response.content:
        return None

    try:
        return response.json()
    except ValueError as exc:
        raise ApiClientError(
            message=f'Réponse JSON invalide reçue de {service.upper()}.',
            status_code=502,
            code='BAD_GATEWAY',
        ) from exc


def api_raw_request(
    service: str,
    method: str,
    path: str,
    request: HttpRequest | None = None,
    params: dict[str, Any] | None = None,
    timeout: float | None = None,
) -> requests.Response:
    """Call a FORSA microservice endpoint returning binary content (documents/images)."""
    response = _perform_http_request(
        service=service,
        method=method,
        path=path,
        request=request,
        params=params,
        timeout=timeout,
    )

    if not response.ok:
        message, code, details = _extract_error(response)
        raise ApiClientError(
            message=message,
            status_code=response.status_code,
            code=code,
            details=details,
        )

    return response
