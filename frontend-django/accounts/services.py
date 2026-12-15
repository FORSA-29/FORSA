"""MS1 authentication service wrappers for the FORSA MS4 Django frontend."""

from __future__ import annotations

import logging
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from django.http import HttpRequest

from core.api_client import (
    SESSION_REFRESH_TOKEN,
    ApiClientError,
    api_request,
)

logger = logging.getLogger(__name__)

ALLOWED_ROLES = frozenset({'CUSTOMER', 'MERCHANT', 'ADMIN'})
ACTIVE_ACCOUNT_STATUS = 'ACTIVE'


@dataclass(frozen=True, slots=True)
class Ms1LoginResult:
    """Validated authentication payload returned by MS1 login."""

    access_token: str
    refresh_token: str
    user: dict[str, Any]


def _bad_gateway(
    message: str = "Réponse inattendue du service d'authentification.",
) -> ApiClientError:
    return ApiClientError(message=message, status_code=502, code='BAD_GATEWAY')


def _require_non_empty_str(value: Any) -> str:
    if not isinstance(value, str) or not value.strip():
        raise _bad_gateway()
    return value.strip()


def _normalize_user(raw_user: Any) -> dict[str, Any]:
    if not isinstance(raw_user, Mapping):
        raise _bad_gateway()

    user_id = _require_non_empty_str(raw_user.get('id'))
    email = _require_non_empty_str(raw_user.get('email'))

    raw_role = raw_user.get('role')
    if not isinstance(raw_role, str):
        raise _bad_gateway("Rôle utilisateur invalide reçu du service d'authentification.")
    role = raw_role.strip().upper()
    if role not in ALLOWED_ROLES:
        raise _bad_gateway("Rôle utilisateur non pris en charge.")

    raw_status = raw_user.get('status')
    if not isinstance(raw_status, str) or not raw_status.strip():
        raise _bad_gateway("Statut de compte manquant dans la réponse d'authentification.")
    status = raw_status.strip().upper()
    if status == 'SUSPENDED':
        raise ApiClientError(
            message="Ce compte a été suspendu. Contactez un administrateur.",
            status_code=403,
            code='FORBIDDEN',
        )
    if status == 'DELETED':
        raise ApiClientError(
            message="Ce compte n'est plus actif.",
            status_code=403,
            code='FORBIDDEN',
        )
    if status != ACTIVE_ACCOUNT_STATUS:
        raise _bad_gateway("Statut de compte non reconnu reçu du service d'authentification.")

    shop = raw_user.get('shop')
    shop_id = raw_user.get('shopId')
    shop_status = raw_user.get('shopStatus')
    normalized_shop: dict[str, Any] | None = None
    if isinstance(shop, Mapping):
        normalized_shop = {
            'id': shop.get('id'),
            'name': shop.get('name'),
            'status': shop.get('status'),
        }
        shop_id = shop_id or shop.get('id')
        shop_status = shop_status or shop.get('status')

    normalized: dict[str, Any] = {
        'id': user_id,
        'email': email,
        'fullName': raw_user.get('fullName') if isinstance(raw_user.get('fullName'), str) else '',
        'phone': raw_user.get('phone') if isinstance(raw_user.get('phone'), str) else None,
        'role': role,
        'status': status,
        'phoneVerified': bool(raw_user.get('phoneVerified', False)),
        'emailVerified': bool(raw_user.get('emailVerified', False)),
    }
    if shop_id:
        normalized['shopId'] = shop_id
    if isinstance(shop_status, str) and shop_status.strip():
        normalized['shopStatus'] = shop_status.strip().upper()
    if normalized_shop is not None:
        normalized['shop'] = normalized_shop
    return normalized


def login_with_ms1(email: str, password: str) -> Ms1LoginResult:
    """Authenticate credentials against MS1 and validate user status, role, and tokens."""
    payload = api_request(
        'ms1',
        'POST',
        '/api/auth/login',
        request=None,
        json_data={
            'email': (email or '').strip(),
            'password': password or '',
        },
    )

    if not isinstance(payload, Mapping):
        raise _bad_gateway()

    access_token = _require_non_empty_str(payload.get('accessToken'))
    refresh_token = _require_non_empty_str(payload.get('refreshToken'))
    user = _normalize_user(payload.get('user'))

    return Ms1LoginResult(
        access_token=access_token,
        refresh_token=refresh_token,
        user=user,
    )


def revoke_refresh_token(refresh_token: str | None) -> None:
    """Best-effort revocation of a refresh token against MS1 without sending session JWT."""
    if not isinstance(refresh_token, str) or not refresh_token.strip():
        return
    api_request(
        'ms1',
        'POST',
        '/api/auth/logout',
        request=None,
        json_data={'refreshToken': refresh_token.strip()},
    )


def logout_with_ms1(request: HttpRequest) -> None:
    """Revoke the active session refresh token in MS1 when one exists.

    Passes ``request=None`` so an expired access token does not trigger an
    unnecessary token refresh right before logging out.
    """
    refresh_token = request.session.get(SESSION_REFRESH_TOKEN)
    if not isinstance(refresh_token, str) or not refresh_token.strip():
        return
    try:
        revoke_refresh_token(refresh_token)
    except ApiClientError as exc:
        logger.warning(
            'MS1 logout revocation failed (%s, HTTP %s).',
            exc.code,
            exc.status_code,
        )
