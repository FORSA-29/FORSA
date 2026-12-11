"""Sessions : création, rotation et révocation des refresh tokens."""
from __future__ import annotations

import ipaddress
import logging
import re
import secrets
from datetime import timedelta

from django.conf import settings
from django.db.models import Q
from django.utils import timezone

from accounts.models import log_audit
from authentication.models import RefreshToken
from ops.errors import ForbiddenError, UnauthorizedError
from ops.jwt_keys import build_token_payload, generate_access_token, hash_token

logger = logging.getLogger(__name__)


def client_ip(request) -> str | None:
    """IP du client pour l'audit et le rate limiting.

    ``X-Forwarded-For`` n'est lu que si ``TRUST_PROXY_HEADERS`` est activé
    (déploiement derrière Traefik). On prend alors le dernier maillon, ajouté
    par le proxy de confiance, et on vérifie qu'il s'agit bien d'une IP : un
    client direct ne peut donc pas injecter une valeur arbitraire.
    """
    if request is None:
        return None
    remote = request.META.get("REMOTE_ADDR")
    if getattr(settings, "TRUST_PROXY_HEADERS", False):
        forwarded = request.META.get("HTTP_X_FORWARDED_FOR")
        if forwarded:
            candidate = forwarded.split(",")[-1].strip()
            try:
                return str(ipaddress.ip_address(candidate))
            except ValueError:
                pass
    return remote


def parse_device_name(user_agent: str | None = None, device_header: str | None = None) -> str:
    if device_header and len(device_header) < 50 and not device_header.startswith("Mozilla/"):
        return device_header
    if not user_agent:
        return "Navigateur Web"

    os_name = ""
    if re.search(r"windows nt 10", user_agent, re.I):
        os_name = "Windows 10/11"
    elif re.search(r"windows", user_agent, re.I):
        os_name = "Windows"
    elif re.search(r"iphone", user_agent, re.I):
        os_name = "iPhone"
    elif re.search(r"ipad", user_agent, re.I):
        os_name = "iPad"
    elif re.search(r"android", user_agent, re.I):
        os_name = "Android"
    elif re.search(r"macintosh|mac os x", user_agent, re.I):
        os_name = "macOS"
    elif re.search(r"linux", user_agent, re.I):
        os_name = "Linux"

    browser = "Navigateur Web"
    if re.search(r"edg/", user_agent, re.I):
        browser = "Edge"
    elif re.search(r"chrome|crios", user_agent, re.I) and not re.search(r"edg/|opr/", user_agent, re.I):
        browser = "Chrome"
    elif re.search(r"firefox|fxios", user_agent, re.I):
        browser = "Firefox"
    elif re.search(r"safari", user_agent, re.I) and not re.search(r"chrome", user_agent, re.I):
        browser = "Safari"
    elif re.search(r"opr/", user_agent, re.I):
        browser = "Opera"

    return f"{browser} sur {os_name}" if os_name else browser


def create_session(user, request=None) -> dict:
    shop = getattr(user, "shop", None)
    payload = build_token_payload(user, shop)
    access_token = generate_access_token(payload)

    refresh_token = secrets.token_hex(40)
    user_agent = request.META.get("HTTP_USER_AGENT") if request else None
    device = parse_device_name(
        user_agent, request.META.get("HTTP_X_DEVICE_ID") if request else None
    )

    RefreshToken.objects.filter(user_id=str(user.id)).filter(
        Q(expires_at__lt=timezone.now()) | Q(revoked=True)
    ).delete()

    if user_agent or device:
        dup_query = Q()
        if user_agent:
            dup_query |= Q(user_agent=user_agent)
        if device:
            dup_query |= Q(device=device)
        RefreshToken.objects.filter(user_id=str(user.id), revoked=False).filter(dup_query).update(
            revoked=True
        )

    RefreshToken.objects.create(
        token_hash=hash_token(refresh_token),
        user_id=str(user.id),
        device=device,
        user_agent=user_agent,
        ip_address=client_ip(request),
        revoked=False,
        expires_at=timezone.now() + timedelta(seconds=settings.JWT_REFRESH_TTL_SECONDS),
    )

    return {
        "accessToken": access_token,
        "refreshToken": refresh_token,
        "expiresIn": 15 * 60,
    }


def rotate_refresh_token(raw_refresh_token: str, request=None) -> dict:
    if not raw_refresh_token:
        raise UnauthorizedError("Refresh token manquant.")

    token_hash = hash_token(raw_refresh_token)
    session = (
        RefreshToken.objects.select_related("user", "user__shop")
        .filter(token_hash=token_hash)
        .first()
    )
    if session is None:
        raise UnauthorizedError("Session invalide ou inexistante.")

    if session.revoked:
        logger.warning("Rejeu de refresh token révoqué pour userId=%s", session.user_id)
        RefreshToken.objects.filter(user_id=session.user_id).update(revoked=True)
        log_audit(
            user_id=str(session.user_id),
            action="SESSION_REPLAY_DETECTED_ALL_REVOKED",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT") if request else None,
            metadata={"attemptedTokenHash": token_hash},
        )
        raise UnauthorizedError("Session compromise. Toutes vos sessions ont été invalidées.")

    if session.expires_at <= timezone.now():
        raise UnauthorizedError("Session expirée. Veuillez vous reconnecter.")

    if session.user.status in {"SUSPENDED", "DELETED"}:
        raise ForbiddenError("Compte suspendu ou supprimé.")

    session.revoked = True
    session.save(update_fields=["revoked"])

    new_refresh = secrets.token_hex(40)
    user_agent = (request.META.get("HTTP_USER_AGENT") if request else None) or session.user_agent
    device = parse_device_name(
        user_agent, (request.META.get("HTTP_X_DEVICE_ID") if request else None) or session.device
    )

    RefreshToken.objects.filter(
        user_id=session.user_id, expires_at__lt=timezone.now()
    ).delete()

    RefreshToken.objects.create(
        token_hash=hash_token(new_refresh),
        user_id=str(session.user_id),
        device=device,
        user_agent=user_agent,
        ip_address=client_ip(request) or session.ip_address,
        revoked=False,
        expires_at=timezone.now() + timedelta(seconds=settings.JWT_REFRESH_TTL_SECONDS),
    )

    shop = getattr(session.user, "shop", None)
    access_token = generate_access_token(build_token_payload(session.user, shop))
    return {
        "accessToken": access_token,
        "refreshToken": new_refresh,
        "expiresIn": 15 * 60,
    }


def revoke_refresh_token(raw_refresh_token: str) -> bool:
    if not raw_refresh_token:
        return False
    return (
        RefreshToken.objects.filter(token_hash=hash_token(raw_refresh_token)).update(revoked=True)
        > 0
    )


def list_user_sessions(user_id) -> list[dict]:
    sessions = RefreshToken.objects.filter(
        user_id=str(user_id), revoked=False, expires_at__gt=timezone.now()
    ).order_by("-created_at")

    seen: set[str] = set()
    unique: list[dict] = []
    for session in sessions:
        clean_device = parse_device_name(session.user_agent, session.device)
        key = clean_device.lower()
        if key not in seen:
            seen.add(key)
            unique.append(
                {
                    "id": str(session.id),
                    "device": clean_device,
                    "userAgent": session.user_agent,
                    "ipAddress": session.ip_address,
                    "createdAt": session.created_at,
                    "expiresAt": session.expires_at,
                }
            )
    return unique


def revoke_session_by_id(user_id, session_id: str) -> bool:
    return RefreshToken.objects.filter(id=session_id, user_id=str(user_id)).update(revoked=True) > 0
