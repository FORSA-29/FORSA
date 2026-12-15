"""Génération / chargement des clés RSA et émission des JWT (RS256 + JWKS)."""
from __future__ import annotations

import base64
import hashlib
import time
from pathlib import Path

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.conf import settings

_private_key: str | None = None
_public_key: str | None = None


def _normalize_pem(value: str) -> str:
    return value.replace("\\n", "\n").strip() + "\n"


def _generate_keys() -> tuple[str, str]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_pem = key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ).decode("utf-8")
    public_pem = key.public_key().public_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    ).decode("utf-8")
    return private_pem, public_pem


def get_keys() -> tuple[str, str]:
    """Retourne (private_pem, public_pem)."""
    global _private_key, _public_key
    if _private_key and _public_key:
        return _private_key, _public_key

    env_private = getattr(settings, "JWT_PRIVATE_KEY", None)
    env_public = getattr(settings, "JWT_PUBLIC_KEY", None)
    if env_private and env_public:
        _private_key, _public_key = _normalize_pem(env_private), _normalize_pem(env_public)
        return _private_key, _public_key

    private_path = Path(settings.JWT_PRIVATE_KEY_PATH)
    public_path = Path(settings.JWT_PUBLIC_KEY_PATH)
    if private_path.exists() and public_path.exists():
        _private_key = private_path.read_text(encoding="utf-8")
        _public_key = public_path.read_text(encoding="utf-8")
        return _private_key, _public_key

    if not settings.DEBUG and not getattr(settings, "IS_TEST", False):
        raise RuntimeError("Clés RSA JWT introuvables en production.")

    _private_key, _public_key = _generate_keys()
    try:
        private_path.parent.mkdir(parents=True, exist_ok=True)
        private_path.write_text(_private_key, encoding="utf-8")
        public_path.write_text(_public_key, encoding="utf-8")
    except OSError:
        pass
    return _private_key, _public_key


def get_public_key() -> str:
    return get_keys()[1]


def effective_role(user, roles: list[str]) -> str:
    """Rôle actif, aligné sur ``mode`` (et sur l'objet ``user`` renvoyé par l'API).

    - ``ADMIN`` reste ``ADMIN`` quel que soit le mode (l'admin navigue en mode
      customer côté frontend mais doit passer les gardes ``requireRole('ADMIN')``).
    - Un commerçant en mode ``merchant`` obtient ``MERCHANT`` (nécessaire aux
      middlewares ``requireRole`` de MS3/MS4, qui lisent ``role`` et non
      ``roles[]``).
    - Sinon, ``CUSTOMER`` (ou le premier rôle connu).
    """
    if "ADMIN" in roles:
        return "ADMIN"
    if user.active_mode == "merchant" and "MERCHANT" in roles:
        return "MERCHANT"
    if "CUSTOMER" in roles:
        return "CUSTOMER"
    return roles[0] if roles else "CUSTOMER"


def build_token_payload(user, shop=None) -> dict:
    roles = list(user.roles or [])
    shop_status = shop.verification_status if shop else None
    shop_id = str(shop.id) if shop else None
    return {
        "sub": str(user.id),
        "roles": roles,
        "mode": user.active_mode,
        "shopStatus": shop_status,
        "role": effective_role(user, roles),
        "email": user.email,
        "emailVerified": bool(user.email_verified_at),
        "phone": user.phone_e164,
        "fullName": user.full_name,
        "shopId": shop_id,
        "merchantId": str(user.id) if (user.active_mode == "merchant" or shop) else None,
    }


def generate_access_token(payload: dict) -> str:
    now = int(time.time())
    body = dict(payload)
    body.update(
        {
            "iat": now,
            "exp": now + settings.JWT_ACCESS_TTL_SECONDS,
            "iss": settings.JWT_ISSUER,
        }
    )
    return jwt.encode(
        body,
        get_keys()[0],
        algorithm="RS256",
        headers={"kid": settings.JWT_KEY_ID},
    )


def decode_token(token: str) -> dict:
    return jwt.decode(
        token,
        get_public_key(),
        algorithms=["RS256"],
        issuer=settings.JWT_ISSUER,
        options={"require": ["exp", "iat", "sub"]},
    )


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _b64url_uint(value: int) -> str:
    length = max(1, (value.bit_length() + 7) // 8)
    raw = value.to_bytes(length, "big")
    return base64.urlsafe_b64encode(raw).rstrip(b"=").decode("ascii")


def get_jwks() -> dict:
    public_key = serialization.load_pem_public_key(get_public_key().encode("utf-8"))
    numbers = public_key.public_numbers()
    return {
        "keys": [
            {
                "kty": "RSA",
                "n": _b64url_uint(numbers.n),
                "e": _b64url_uint(numbers.e),
                "kid": settings.JWT_KEY_ID,
                "use": "sig",
                "alg": "RS256",
                "publicKey": get_public_key(),
            }
        ]
    }
