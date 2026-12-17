"""Sérialisation JSON camelCase compatible avec la SPA React."""
from __future__ import annotations

from accounts.models import AuditLog, User, UserPreferences


def iso(value) -> str | None:
    if value is None:
        return None
    return value.isoformat().replace("+00:00", "Z")


def preferences_dict(prefs: UserPreferences | None) -> dict:
    if prefs is None:
        return {
            "preferredLocation": None,
            "preferredLatitude": None,
            "preferredLongitude": None,
            "searchRadiusKm": 10,
            "pushEnabled": True,
            "telegramNotifications": True,
            "emailNotifications": True,
        }
    return {
        "preferredLocation": prefs.preferred_location,
        "preferredLatitude": prefs.preferred_latitude,
        "preferredLongitude": prefs.preferred_longitude,
        "searchRadiusKm": prefs.search_radius_km,
        "pushEnabled": prefs.push_enabled,
        "telegramNotifications": prefs.telegram_notifications,
        "emailNotifications": prefs.email_notifications,
    }


def shop_brief(shop) -> dict | None:
    if shop is None:
        return None
    return {
        "id": str(shop.id),
        "name": shop.name,
        "description": shop.description,
        "category": shop.category,
        "registryNumber": shop.registry_number,
        "address": shop.address,
        "latitude": shop.latitude,
        "longitude": shop.longitude,
        "phone": shop.phone,
        "verificationStatus": shop.verification_status,
        "logoUrl": shop.logo_url,
        "openingHours": shop.opening_hours,
    }


def shop_short(shop) -> dict | None:
    if shop is None:
        return None
    return {
        "id": str(shop.id),
        "userId": str(shop.user_id),
        "name": shop.name,
        "description": shop.description,
        "category": shop.category,
        "registryNumber": shop.registry_number,
        "address": shop.address,
        "latitude": shop.latitude,
        "longitude": shop.longitude,
        "phone": shop.phone,
        "openingHours": shop.opening_hours,
        "logoUrl": shop.logo_url,
        "verificationStatus": shop.verification_status,
        "rejectReason": shop.reject_reason,
        "suspensionReason": shop.suspension_reason,
        "createdAt": iso(shop.created_at),
        "updatedAt": iso(shop.updated_at),
    }


def user_dict(user: User, *, with_shop: bool = True) -> dict:
    shop = getattr(user, "shop", None) if with_shop else None
    prefs = getattr(user, "preferences", None)
    return {
        "id": str(user.id),
        "phoneE164": user.phone_e164,
        "phone": user.phone_e164,
        "fullName": user.full_name,
        "avatarUrl": user.avatar_url,
        "email": user.email,
        "emailVerifiedAt": iso(user.email_verified_at),
        "emailVerified": bool(user.email_verified_at),
        "email_verified": bool(user.email_verified_at),
        "hasPassword": user.has_usable_password(),
        "pendingEmail": user.pending_email,
        "roles": list(user.roles or []),
        "isAdmin": "ADMIN" in (user.roles or []),
        "activeMode": user.active_mode,
        "role": (
            "ADMIN"
            if "ADMIN" in (user.roles or [])
            else (
                "MERCHANT"
                if user.active_mode == "merchant" and "MERCHANT" in (user.roles or [])
                else "CUSTOMER"
            )
        ),
        "status": user.status,
        "phoneVerified": True,
        "createdAt": iso(user.created_at),
        "shop": shop_brief(shop),
        "shopStatus": shop.verification_status if shop else None,
        "preferences": preferences_dict(prefs),
    }


def auth_user_dict(user: User) -> dict:
    shop = getattr(user, "shop", None)
    return {
        "id": str(user.id),
        "phone": user.phone_e164,
        "phoneE164": user.phone_e164,
        "roles": list(user.roles or []),
        "isAdmin": "ADMIN" in (user.roles or []),
        "role": (
            "ADMIN"
            if "ADMIN" in (user.roles or [])
            else (
                "MERCHANT"
                if user.active_mode == "merchant" and "MERCHANT" in (user.roles or [])
                else "CUSTOMER"
            )
        ),
        "activeMode": user.active_mode,
        "status": user.status,
        "email": user.email,
        "pendingEmail": user.pending_email,
        "emailVerified": bool(user.email_verified_at),
        "email_verified": bool(user.email_verified_at),
        "hasPassword": user.has_usable_password(),
        "fullName": user.full_name,
        "avatarUrl": user.avatar_url,
        "shop": shop_short(shop),
        "preferences": preferences_dict(getattr(user, "preferences", None)),
    }


def audit_dict(entry: AuditLog) -> dict:
    return {
        "id": str(entry.id),
        "userId": str(entry.user_id) if entry.user_id else None,
        "action": entry.action,
        "ipAddress": entry.ip_address,
        "userAgent": entry.user_agent,
        "metadata": entry.metadata,
        "createdAt": iso(entry.created_at),
    }
