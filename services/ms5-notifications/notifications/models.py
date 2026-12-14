"""Modèles ORM Django pour MS5 (notifications, contacts, boutiques, idempotence)."""
from __future__ import annotations

import uuid

from django.db import models


class NotificationChannel(models.TextChoices):
    IN_APP = "IN_APP", "IN_APP"
    EMAIL = "EMAIL", "EMAIL"


class NotificationStatus(models.TextChoices):
    QUEUED = "QUEUED", "QUEUED"
    SENT = "SENT", "SENT"
    FAILED = "FAILED", "FAILED"


class Notification(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user_id = models.UUIDField(db_column="user_id")
    type = models.CharField(max_length=120)
    title = models.TextField()
    body = models.TextField()
    data = models.JSONField(null=True, blank=True)
    channel = models.CharField(max_length=16, choices=NotificationChannel.choices)
    status = models.CharField(
        max_length=16,
        choices=NotificationStatus.choices,
        default=NotificationStatus.QUEUED,
    )
    template = models.CharField(max_length=120, null=True, blank=True)
    attempts = models.IntegerField(default=0)
    last_error = models.TextField(null=True, blank=True, db_column="last_error")
    read_at = models.DateTimeField(null=True, blank=True, db_column="read_at")
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    sent_at = models.DateTimeField(null=True, blank=True, db_column="sent_at")
    next_attempt_at = models.DateTimeField(null=True, blank=True, db_column="next_attempt_at")

    class Meta:
        db_table = "notifications"
        indexes = [
            models.Index(fields=["user_id", "created_at"], name="idx_notif_user_created"),
            models.Index(fields=["user_id", "read_at"], name="idx_notif_user_read"),
            models.Index(
                fields=["channel", "status", "next_attempt_at"],
                name="idx_notif_email_queue",
            ),
        ]

    def to_dict(self) -> dict:
        def _iso(dt):
            if dt is None:
                return None
            return dt.isoformat().replace("+00:00", "Z")

        return {
            "id": str(self.id),
            "type": self.type,
            "title": self.title,
            "body": self.body,
            "data": self.data,
            "channel": self.channel,
            "status": self.status,
            "attempts": self.attempts,
            "lastError": self.last_error,
            "readAt": _iso(self.read_at),
            "createdAt": _iso(self.created_at),
            "sentAt": _iso(self.sent_at),
        }


class Contact(models.Model):
    user_id = models.UUIDField(primary_key=True, db_column="user_id")
    email = models.CharField(max_length=320, null=True, blank=True)
    full_name = models.CharField(max_length=255, null=True, blank=True, db_column="full_name")
    role = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "contacts"


class Shop(models.Model):
    shop_id = models.UUIDField(primary_key=True, db_column="shop_id")
    user_id = models.UUIDField(db_column="user_id", db_index=True)
    name = models.CharField(max_length=255)
    created_at = models.DateTimeField(auto_now_add=True, db_column="created_at")
    updated_at = models.DateTimeField(auto_now=True, db_column="updated_at")

    class Meta:
        db_table = "shops"


class ProcessedEvent(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    event_id = models.CharField(max_length=255, unique=True, db_column="event_id")
    processed_at = models.DateTimeField(auto_now_add=True, db_column="processed_at")

    class Meta:
        db_table = "processed_events"
