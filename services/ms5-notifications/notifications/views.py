"""Contrôleurs HTTP Django pour le centre de notifications (/api/notifications)."""
from __future__ import annotations

import uuid
from datetime import datetime, timezone

from django.http import JsonResponse
from django.views import View

from notifications.models import Notification, NotificationChannel
from ops.auth import require_auth

MAX_LIMIT = 100


def _error(code: str, message: str, status: int) -> JsonResponse:
    return JsonResponse({"error": {"code": code, "message": message}}, status=status)


def _parse_positive_int(raw: str | None, default: int, field: str) -> int:
    if raw is None or raw == "":
        return default
    try:
        val = int(raw)
    except ValueError as exc:
        raise ValueError(f"Paramètre {field} invalide.") from exc
    if val < 1:
        raise ValueError(f"Paramètre {field} doit être >= 1.")
    return val


class NotificationListView(View):
    @require_auth
    def get(self, request):
        user_id = request.auth_user["sub"]
        try:
            page = _parse_positive_int(request.GET.get("page"), 1, "page")
            limit = min(_parse_positive_int(request.GET.get("limit"), 20, "limit"), MAX_LIMIT)
        except ValueError as exc:
            return _error("BAD_REQUEST", str(exc), 400)

        unread_param = request.GET.get("unread")
        if unread_param is not None and unread_param not in {"true", "false"}:
            return _error("BAD_REQUEST", "Paramètre unread invalide.", 400)

        unread_only = unread_param == "true"
        base_qs = Notification.objects.filter(
            user_id=user_id,
            channel=NotificationChannel.IN_APP,
        )
        filtered_qs = base_qs.filter(read_at__isnull=True) if unread_only else base_qs

        total = filtered_qs.count()
        unread_count = base_qs.filter(read_at__isnull=True).count()
        offset = (page - 1) * limit
        items = [
            notif.to_dict()
            for notif in filtered_qs.order_by("-created_at")[offset : offset + limit]
        ]

        return JsonResponse(
            {
                "items": items,
                "page": page,
                "limit": limit,
                "total": total,
                "unreadCount": unread_count,
            },
            status=200,
        )


class NotificationMarkReadView(View):
    @require_auth
    def patch(self, request, notification_id: str):
        user_id = request.auth_user["sub"]
        try:
            parsed_id = str(uuid.UUID(notification_id))
        except ValueError:
            return _error("BAD_REQUEST", "Identifiant de notification invalide.", 400)

        existing = Notification.objects.filter(id=parsed_id, user_id=user_id).first()
        if not existing:
            return _error("NOT_FOUND", "Notification introuvable.", 404)

        if existing.read_at is None:
            now = datetime.now(timezone.utc)
            Notification.objects.filter(id=parsed_id, user_id=user_id).update(read_at=now)
            existing.read_at = now

        return JsonResponse({"notification": existing.to_dict()}, status=200)


class NotificationMarkAllReadView(View):
    @require_auth
    def post(self, request):
        user_id = request.auth_user["sub"]
        now = datetime.now(timezone.utc)
        updated = Notification.objects.filter(
            user_id=user_id,
            channel=NotificationChannel.IN_APP,
            read_at__isnull=True,
        ).update(read_at=now)
        return JsonResponse({"updated": updated}, status=200)
