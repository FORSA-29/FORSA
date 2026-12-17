"""MS1 RS256 JWT authentication, public key caching, and authorization guards.

Direct Django/DRF translation of ``services/ms2-catalogue/src/middleware/auth.ts``,
``src/middleware/authorize.ts``, and ``src/middleware/internalAuth.ts``.

MS4 strictly **verifies** asymmetric RS256 JWTs issued by MS1 (Accounts & Shops);
it never signs or issues user tokens. Helpers mirror the Node ``requireAuth`` /
``requireRole`` / ``requireInternalKey`` guards (403 on internal-key mismatch).
"""

from __future__ import annotations

import hmac
import json
import logging
import os
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.conf import settings
from rest_framework.authentication import BaseAuthentication

from common.errors import ApiError

logger = logging.getLogger(__name__)

_VALID_ROLES = frozenset({"CUSTOMER", "MERCHANT", "ADMIN"})
_VALID_MERCHANT_STATUSES = frozenset({"PENDING", "APPROVED", "SUSPENDED"})
_VALID_SHOP_STATUSES = frozenset({"PENDING", "APPROVED", "SUSPENDED", "REJECTED"})
_VALID_MODES = frozenset({"customer", "merchant", "admin"})

_key_lock = threading.Lock()
_active_public_key: str | None = None
_last_refresh_attempt: float | None = None
_in_flight_event: threading.Event | None = None


@dataclass(frozen=True)
class MS1Claims:
    """Validated MS1 token claims (mirrors ``JwtPayload`` in the Node/MS2 services)."""

    sub: str
    role: str
    email_verified: bool
    email: str | None = None
    full_name: str | None = None
    merchant_status: str | None = None
    shop_id: str | None = None
    shop_status: str | None = None
    merchant_id: str | None = None  # legacy alias, never used for authorization

    # DRF's IsAuthenticated / request.user contract.
    @property
    def is_authenticated(self) -> bool:  # noqa: D401 - DRF protocol
        return True

    @property
    def is_anonymous(self) -> bool:  # noqa: D401 - DRF protocol
        return False


# ---------------------------------------------------------------------------
# MS1 RSA public key management (cache, single-flight refresh, PEM fallback)
# ---------------------------------------------------------------------------
def _normalize_pem(raw_key: str | None) -> str | None:
    if not isinstance(raw_key, str):
        return None
    normalized = raw_key.replace("\\n", "\n").strip()
    if "PUBLIC KEY" not in normalized:
        return None
    return normalized


def _validate_rsa_public_key(pem: str) -> str | None:
    try:
        loaded = serialization.load_pem_public_key(pem.encode("utf-8"))
    except (ValueError, TypeError):
        return None
    if not isinstance(loaded, rsa.RSAPublicKey):
        return None
    return pem


def _fallback_pem_key() -> str | None:
    raw = (
        getattr(settings, "MS1_JWT_PUBLIC_KEY", "")
        or getattr(settings, "JWT_PUBLIC_KEY", "")
    )
    pem = _normalize_pem(raw)
    if pem and "BEGIN PUBLIC KEY" in pem:
        return pem
    return None


def _shared_key_cache_path() -> Path | None:
    if "test" in sys.argv:
        return None
    svc = str(getattr(settings, "SERVICE_NAME", "ms4") or "ms4").replace("/", "_")
    return Path(tempfile.gettempdir()) / f"forsa_{svc}_ms1_pubkey.pem"


def _read_shared_public_key() -> str | None:
    path = _shared_key_cache_path()
    if path is None or not path.is_file():
        return None
    try:
        pem = _normalize_pem(path.read_text(encoding="utf-8"))
        return _validate_rsa_public_key(pem) if pem else None
    except OSError:
        return None


def _write_shared_public_key(pem: str) -> None:
    path = _shared_key_cache_path()
    if path is None:
        return
    try:
        tmp = path.with_suffix(".tmp")
        tmp.write_text(pem, encoding="utf-8")
        tmp.replace(path)
    except OSError:
        pass


def get_active_public_key() -> str | None:
    """Return the cached MS1 RSA public key, falling back to shared file / PEM."""
    global _active_public_key
    with _key_lock:
        if _active_public_key:
            return _active_public_key
    shared = _read_shared_public_key()
    if shared:
        with _key_lock:
            if not _active_public_key:
                _active_public_key = shared
            return _active_public_key
    return _fallback_pem_key()


def has_ms1_public_key() -> bool:
    """Return True if a usable MS1 public key is loaded or configured."""
    key = get_active_public_key()
    return bool(key and key.strip())


def set_active_public_key(key: str | None) -> None:
    """Explicitly set or clear the in-memory cached public key (primarily for tests)."""
    global _active_public_key
    normalized = _normalize_pem(key) if key is not None else None
    with _key_lock:
        _active_public_key = normalized
    if normalized:
        _write_shared_public_key(normalized)


def reset_public_key_cache() -> None:
    """Clear cached key and refresh cooldown state (used between tests)."""
    global _active_public_key, _last_refresh_attempt, _in_flight_event
    with _key_lock:
        _active_public_key = None
        _last_refresh_attempt = None
        _in_flight_event = None


def _fetch_key_from_ms1(url: str) -> str | None:
    timeout = max(0.5, float(getattr(settings, "MS1_KEY_FETCH_TIMEOUT_SECONDS", 5.0)))
    req = urllib.request.Request(
        url,
        headers={
            "Accept": "application/json, text/plain",
            "User-Agent": "FORSA-Service/1.0",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status_code = getattr(resp, "status", 200)
        if status_code != 200:
            logger.warning("MS1 public key endpoint returned HTTP %s", status_code)
            return None
        raw_text = resp.read().decode("utf-8", errors="replace").strip()

    candidate: str | None = None
    if raw_text.startswith("{"):
        try:
            payload = json.loads(raw_text)
        except json.JSONDecodeError:
            logger.warning("MS1 public key endpoint returned invalid JSON.")
            return None
        if isinstance(payload, dict):
            raw_val = payload.get("publicKey") or payload.get("key")
            if isinstance(raw_val, str):
                candidate = raw_val
    else:
        candidate = raw_text

    pem = _normalize_pem(candidate)
    if not pem:
        logger.warning("MS1 public key response did not contain a valid PEM key.")
        return None
    validated = _validate_rsa_public_key(pem)
    if validated is None:
        logger.warning("MS1 public key response failed RSA PEM validation.")
        return None
    return validated


_DEFAULT_DOCKER_KEY_URLS = (
    "http://ms1-accounts-1:3001/api/auth/public-key",
    "http://ms1-accounts-2:3001/api/auth/public-key",
    "http://host.docker.internal:3001/api/auth/public-key",
)
_DEFAULT_RAILWAY_KEY_URLS = (
    "https://ms1-accounts-production-38008782.up.railway.app/api/auth/public-key",
    "http://ms1-accounts.railway.internal:3001/api/auth/public-key",
)


def _candidate_key_urls() -> list[str]:
    """MS1_PUBLIC_KEY_URL (comma-separated URLs), plus runtime fallbacks.

    Returns an empty list when MS1_PUBLIC_KEY_URL is unset so unit tests running
    with empty settings preserve static-PEM / no-network behaviour.
    """
    raw = str(getattr(settings, "MS1_PUBLIC_KEY_URL", "") or "")
    configured = [u.strip() for u in raw.split(",") if u.strip()]
    if not configured:
        return []
    on_railway = bool(
        os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_PROJECT_ID")
    )
    fallbacks = _DEFAULT_RAILWAY_KEY_URLS if on_railway else _DEFAULT_DOCKER_KEY_URLS
    urls: list[str] = []
    for url in [*configured, *fallbacks]:
        if url not in urls:
            urls.append(url)
    return urls


def refresh_ms1_public_key(*, force: bool = False) -> str | None:
    """Fetch MS1's public key with single-flight deduplication and cooldown.

    Records the attempt timestamp before performing network I/O so both
    successes and outages honor the cooldown window without stampeding MS1.
    """
    global _active_public_key, _last_refresh_attempt, _in_flight_event

    endpoint_urls = _candidate_key_urls()
    if not endpoint_urls:
        return get_active_public_key()

    cooldown = max(0.0, float(getattr(settings, "KEY_REFRESH_COOLDOWN_SECONDS", 60.0)))
    # Sans clé en cache, réessayer vite (3 s max) au lieu de bloquer 60 s en 503.
    if not get_active_public_key():
        cooldown = min(cooldown, 3.0)

    with _key_lock:
        if _in_flight_event is not None:
            wait_event = _in_flight_event
            leader = False
        else:
            now = time.monotonic()
            if (
                not force
                and _last_refresh_attempt is not None
                and (now - _last_refresh_attempt) < cooldown
            ):
                logger.debug("Skipping MS1 public key refresh: cooldown active.")
                if _active_public_key:
                    return _active_public_key
                return _fallback_pem_key()

            _last_refresh_attempt = now
            _in_flight_event = threading.Event()
            wait_event = _in_flight_event
            leader = True

    if not leader:
        wait_event.wait(timeout=max(1.0, float(getattr(settings, "MS1_KEY_FETCH_TIMEOUT_SECONDS", 5.0)) + 2.0))
        return get_active_public_key()

    fetched_key: str | None = None
    try:
        for endpoint_url in endpoint_urls:
            try:
                fetched_key = _fetch_key_from_ms1(endpoint_url)
            except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
                logger.warning("Failed to refresh MS1 public key from %s: %s", endpoint_url, exc)
                continue
            if fetched_key:
                with _key_lock:
                    _active_public_key = fetched_key
                _write_shared_public_key(fetched_key)
                logger.info("Refreshed MS1 RS256 public key from %s", endpoint_url)
                break
        if not fetched_key:
            logger.error(
                "MS1 public key unreachable on every URL tried: %s",
                ", ".join(endpoint_urls),
            )
    finally:
        with _key_lock:
            if _in_flight_event is wait_event:
                _in_flight_event = None
            wait_event.set()

    return get_active_public_key()


# ---------------------------------------------------------------------------
# JWT verification & strict post-verification claim parsing
# ---------------------------------------------------------------------------
def _invalid_token_error() -> ApiError:
    return ApiError("Invalid token", code="UNAUTHORIZED", status=401)


def _resolve_effective_role(
    raw_role: Any,
    raw_roles: Any,
    raw_mode: Any,
) -> str:
    """Resolve effective role from legacy ``role`` or MS1 ``roles`` + ``mode`` claims.

    ADMIN first (MS1 contract v1.1): an admin navigates in customer mode but
    must still pass requireRole('ADMIN'), e.g.
    ``{role:'ADMIN', roles:['ADMIN'], mode:'customer'} -> ADMIN``.
    """
    if raw_role is not None and (not isinstance(raw_role, str) or raw_role not in _VALID_ROLES):
        raise _invalid_token_error()

    roles_list: list[str] | None = None
    if raw_roles is not None:
        if (
            not isinstance(raw_roles, list)
            or len(raw_roles) == 0
            or not all(isinstance(r, str) and r in _VALID_ROLES for r in raw_roles)
        ):
            raise _invalid_token_error()
        roles_list = raw_roles

    # ADMIN priority — before any mode branch (admin tokens carry mode='customer').
    if raw_role == "ADMIN" or (roles_list is not None and "ADMIN" in roles_list):
        return "ADMIN"

    mode_str: str | None = None
    if raw_mode is not None:
        if not isinstance(raw_mode, str) or raw_mode.strip().lower() not in _VALID_MODES:
            raise _invalid_token_error()
        mode_str = raw_mode.strip().lower()

    if mode_str == "merchant":
        has_merchant = (
            ("MERCHANT" in roles_list)
            if roles_list is not None
            else (raw_role == "MERCHANT")
        )
        if not has_merchant:
            raise _invalid_token_error()
        return "MERCHANT"

    if mode_str == "customer":
        if roles_list is not None and "CUSTOMER" not in roles_list and raw_role != "CUSTOMER":
            raise _invalid_token_error()
        return "CUSTOMER"

    if mode_str == "admin":
        has_admin = (
            ("ADMIN" in roles_list)
            if roles_list is not None
            else (raw_role == "ADMIN")
        )
        if not has_admin:
            raise _invalid_token_error()
        return "ADMIN"

    # MS1 tokens with a `roles` array must supply `mode` unless purely single CUSTOMER.
    if roles_list is not None:
        if roles_list == ["CUSTOMER"] and raw_role in (None, "CUSTOMER"):
            return "CUSTOMER"
        raise _invalid_token_error()

    # Legacy single-role Node contract (no `roles` array and no `mode` claim).
    if raw_role is not None:
        return raw_role

    raise _invalid_token_error()


def validate_ms1_claims(raw_payload: dict[str, Any]) -> MS1Claims:
    """Validate verified JWT claims against MS2 & MS1 real token contracts."""
    if not isinstance(raw_payload, dict):
        raise _invalid_token_error()

    sub = raw_payload.get("sub")
    if not isinstance(sub, str) or len(sub.strip()) == 0:
        raise _invalid_token_error()

    role = _resolve_effective_role(
        raw_payload.get("role"),
        raw_payload.get("roles"),
        raw_payload.get("mode"),
    )

    email_verified = raw_payload.get("emailVerified")
    if not isinstance(email_verified, bool):
        raise _invalid_token_error()

    merchant_status = raw_payload.get("merchantStatus")
    if merchant_status is not None and (
        not isinstance(merchant_status, str)
        or merchant_status not in _VALID_MERCHANT_STATUSES
    ):
        raise _invalid_token_error()

    shop_status = raw_payload.get("shopStatus")
    if shop_status is not None and (
        not isinstance(shop_status, str)
        or shop_status not in _VALID_SHOP_STATUSES
    ):
        raise _invalid_token_error()

    effective_merchant_status = (
        merchant_status if merchant_status is not None else shop_status
    )

    email = raw_payload.get("email")
    if email is not None and not isinstance(email, str):
        raise _invalid_token_error()

    full_name = raw_payload.get("fullName")
    if full_name is not None and not isinstance(full_name, str):
        raise _invalid_token_error()

    shop_id = raw_payload.get("shopId")
    if shop_id is not None and not isinstance(shop_id, str):
        raise _invalid_token_error()

    merchant_id = raw_payload.get("merchantId")
    if merchant_id is not None and not isinstance(merchant_id, str):
        raise _invalid_token_error()

    if role == "MERCHANT" and (shop_id is None or len(shop_id.strip()) == 0):
        raise _invalid_token_error()

    return MS1Claims(
        sub=sub,
        role=role,
        email_verified=email_verified,
        email=email,
        full_name=full_name,
        merchant_status=effective_merchant_status,
        shop_id=shop_id,
        shop_status=shop_status,
        merchant_id=merchant_id,
    )


def _decode_jwt(token: str, public_key: str) -> dict[str, Any]:
    algorithm = getattr(settings, "JWT_ALGORITHM", "RS256")
    issuer = getattr(settings, "JWT_ISSUER", "forsa-ms1-accounts")

    try:
        header = jwt.get_unverified_header(token)
    except jwt.PyJWTError as exc:
        raise _invalid_token_error() from exc

    if header.get("alg") != algorithm:
        raise _invalid_token_error()

    return jwt.decode(
        token,
        public_key,
        algorithms=[algorithm],
        issuer=issuer,
        options={
            "verify_signature": True,
            "verify_exp": True,
            "verify_nbf": True,
            "verify_iss": True,
            "require": ["exp", "iss", "sub"],
        },
    )


def verify_ms1_jwt(token: str) -> MS1Claims:
    """Verify an RS256 token against MS1's public key and validate its claims."""
    if not isinstance(token, str) or not token.strip():
        raise _invalid_token_error()

    key_to_use = get_active_public_key()
    if not key_to_use:
        key_to_use = refresh_ms1_public_key()

    if not key_to_use:
        logger.warning("Cannot verify JWT: MS1 RS256 public key is not available.")
        raise ApiError(
            "Authentication service temporarily unavailable",
            code="AUTH_KEY_UNAVAILABLE",
            status=503,
            headers={"Retry-After": "30"},
        )

    try:
        raw_payload = _decode_jwt(token, key_to_use)
    except jwt.InvalidSignatureError:
        refreshed_key = refresh_ms1_public_key()
        if refreshed_key and refreshed_key != key_to_use:
            try:
                raw_payload = _decode_jwt(token, refreshed_key)
                return validate_ms1_claims(raw_payload)
            except jwt.ExpiredSignatureError as exc:
                raise ApiError("Token expired", code="UNAUTHORIZED", status=401) from exc
            except jwt.PyJWTError as exc:
                raise _invalid_token_error() from exc
        raise _invalid_token_error()
    except jwt.ExpiredSignatureError as exc:
        raise ApiError("Token expired", code="UNAUTHORIZED", status=401) from exc
    except jwt.PyJWTError as exc:
        raise _invalid_token_error() from exc

    return validate_ms1_claims(raw_payload)


class MS1JWTAuthentication(BaseAuthentication):
    """DRF authentication class extracting ``Bearer <jwt>`` into ``MS1Claims``.

    Accepte aussi le cookie ``HttpOnly`` ``forsa_access`` déposé par MS1 : le
    SPA n'a plus besoin de stocker le JWT dans ``localStorage``.
    """

    def authenticate(self, request) -> tuple[MS1Claims, str] | None:
        auth_header = request.META.get("HTTP_AUTHORIZATION")
        if auth_header is None:
            auth_header = request.headers.get("Authorization")
        token: str | None = None
        if auth_header and isinstance(auth_header, str):
            if not auth_header.startswith("Bearer "):
                return None
            token = auth_header[7:]
        else:
            cookie_token = request.COOKIES.get(
                getattr(settings, "AUTH_ACCESS_COOKIE", "forsa_access")
            )
            if isinstance(cookie_token, str) and cookie_token:
                token = cookie_token
        if not token:
            return None

        claims = verify_ms1_jwt(token)
        return (claims, token)

    def authenticate_header(self, request) -> str:
        return 'Bearer realm="forsa"'


# ---------------------------------------------------------------------------
# Route guard helpers (preserving exact Express 401/403 status & messages)
# ---------------------------------------------------------------------------
def claims_from_user(user) -> MS1Claims | None:
    return user if isinstance(user, MS1Claims) else None


def require_authentication(request) -> MS1Claims:
    claims = claims_from_user(getattr(request, "user", None))
    if claims is None:
        raise ApiError(
            "Authentication token required.",
            code="UNAUTHORIZED",
            status=401,
        )
    return claims


def require_merchant_read(request) -> MS1Claims:
    """``authenticate`` + ``requireRole('MERCHANT')`` (dashboard, /mine)."""
    claims = require_authentication(request)
    if claims.role != "MERCHANT":
        raise ApiError(
            f"Role '{claims.role}' cannot access this resource.",
            code="FORBIDDEN",
            status=403,
        )
    if not claims.sub:
        raise ApiError("Access denied.", code="FORBIDDEN", status=403)
    return claims


def require_merchant_write(request) -> MS1Claims:
    """The full Express ``merchantGuard`` middleware chain, in order."""
    claims = require_authentication(request)

    if claims.role != "MERCHANT":
        raise ApiError(
            f"Role '{claims.role}' cannot access this resource.",
            code="FORBIDDEN",
            status=403,
        )
    if not claims.email_verified:
        raise ApiError(
            "Email address must be verified to perform this action.",
            code="FORBIDDEN",
            status=403,
        )
    if claims.merchant_status != "APPROVED":
        if claims.merchant_status == "SUSPENDED":
            message = (
                "Your account has been suspended. You cannot publish offers."
            )
        else:
            message = (
                "Your merchant account must be approved to perform this action."
            )
        raise ApiError(message, code="FORBIDDEN", status=403)

    return claims


def require_internal_key(request) -> None:
    """Protect /internal/** recovery routes using constant-time key comparison."""
    provided = request.headers.get("X-Internal-Api-Key")
    expected = getattr(settings, "INTERNAL_API_KEY", "") or ""
    if not provided or not isinstance(provided, str) or not expected:
        raise ApiError(
            "Missing or invalid internal API key.",
            code="FORBIDDEN",
            status=403,
        )

    provided_bytes = provided.encode("utf-8")
    expected_bytes = expected.encode("utf-8")
    if not hmac.compare_digest(provided_bytes, expected_bytes):
        raise ApiError(
            "Missing or invalid internal API key.",
            code="FORBIDDEN",
            status=403,
        )


def require_customer(request) -> MS1Claims:
    """``requireAuth`` + ``requireRole('CUSTOMER')`` (Node parity)."""
    claims = require_authentication(request)
    if claims.role != "CUSTOMER":
        raise ApiError(
            f"Role '{claims.role}' cannot access this resource.",
            code="FORBIDDEN",
            status=403,
        )
    return claims


def require_merchant_role(request) -> MS1Claims:
    """``requireAuth`` + ``requireRole('MERCHANT')`` only (guard applied by caller)."""
    claims = require_authentication(request)
    if claims.role != "MERCHANT":
        raise ApiError(
            f"Role '{claims.role}' cannot access this resource.",
            code="FORBIDDEN",
            status=403,
        )
    return claims


def require_role(request, *roles: str) -> MS1Claims:
    """``authenticate`` + ``requireRole(*roles)`` (MS4 Node parity)."""
    claims = require_authentication(request)
    if claims.role not in roles:
        raise ApiError(
            f"Role '{claims.role}' cannot access this resource.",
            code="FORBIDDEN",
            status=403,
        )
    return claims


def require_admin(request) -> MS1Claims:
    """``authenticate`` + ``requireRole('ADMIN')`` — all /api/admin/** routes."""
    return require_role(request, "ADMIN")
