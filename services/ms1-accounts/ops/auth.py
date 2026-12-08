"""Authentification JWT RS256 et permissions DRF (BasePermission)."""
from __future__ import annotations

from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.permissions import SAFE_METHODS, BasePermission

from ops.errors import ForbiddenError, UnauthorizedError
from ops.jwt_keys import decode_token


class JwtAuthentication(BaseAuthentication):
    """Valide le Bearer token RS256 et attache l'utilisateur + le payload JWT."""

    def authenticate(self, request):
        parts = get_authorization_header(request).split()
        if not parts:
            return None
        if parts[0].lower() != b"bearer" or len(parts) != 2:
            raise UnauthorizedError("En-tête Authorization invalide.")
        try:
            payload = decode_token(parts[1].decode("utf-8"))
        except Exception as exc:  # noqa: BLE001
            raise UnauthorizedError("Token invalide ou expiré.") from exc

        from accounts.models import User

        user = (
            User.objects.select_related("shop", "preferences")
            .filter(id=payload.get("sub"))
            .first()
        )
        if user is None:
            raise UnauthorizedError("Utilisateur introuvable pour ce token.")
        # Un compte suspendu/supprimé perd immédiatement l'accès, même si son
        # access token (15 min) a été émis avant la décision de modération.
        if user.status in {"SUSPENDED", "DELETED"}:
            raise UnauthorizedError("Ce compte a été suspendu ou supprimé.")
        request.jwt_payload = payload
        return (user, payload)

    def authenticate_header(self, request):
        return "Bearer"


class IsAuthenticated(BasePermission):
    def has_permission(self, request, view):
        return bool(request.user and getattr(request.user, "is_authenticated", False))


class IsAdmin(BasePermission):
    def has_permission(self, request, view):
        user = request.user
        if not user or not getattr(user, "is_authenticated", False):
            return False
        has_group = user.groups.filter(name="ADMIN").exists() if hasattr(user, "groups") else False
        if "ADMIN" not in (user.roles or []) and not has_group and not getattr(user, "is_superuser", False):
            raise ForbiddenError("Accès réservé aux administrateurs.")
        return True


class IsMerchantOrReadOnly(BasePermission):
    """Permission DRF métier : lecture libre, écriture réservée aux commerçants/admin."""

    def has_permission(self, request, view):
        if request.method in SAFE_METHODS:
            return True
        user = request.user
        if not user or not getattr(user, "is_authenticated", False):
            return False
        roles = set(user.roles or [])
        return "MERCHANT" in roles or "ADMIN" in roles
