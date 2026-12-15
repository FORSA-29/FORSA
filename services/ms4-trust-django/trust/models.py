"""
Trust domain models — Django ORM translation of the Prisma schema
``services/ms4-trust/prisma/schema.prisma``.

Course method (MVT/ORM): classes -> tables, attributes -> columns,
instances -> rows. Table/column names and PostgreSQL types match Prisma
exactly (``verification_requests``, ``reports``, ``sanctions``,
``moderation_logs``, ``date_checks``, ``reviews``,
``eligible_reservations``, ``shop_ratings``, ``processed_events``), so the
Django service can sit on the same database shape as the Node service.
On SQLite the native enums become plain text columns.
"""

from __future__ import annotations

from django.db import models
from django.db.models.expressions import RawSQL
from django.utils import timezone

from common.fields import PostgresEnumField, TimestampField
from common.identifiers import generate_uuid


def current_timestamp():
    """Database default used by Prisma for ``@default(now())``."""
    return RawSQL("CURRENT_TIMESTAMP", [])


class VerificationStatus(models.TextChoices):
    PENDING = "PENDING", "Pending"
    APPROVED = "APPROVED", "Approved"
    REJECTED = "REJECTED", "Rejected"
    SUSPENDED = "SUSPENDED", "Suspended"


class ReportReason(models.TextChoices):
    EXPIRED_PRODUCT = "EXPIRED_PRODUCT", "Produit périmé"
    SPOILED_FOOD = "SPOILED_FOOD", "Aliment avarié"
    SHOP_CLOSED = "SHOP_CLOSED", "Boutique fermée"
    WRONG_QUANTITY = "WRONG_QUANTITY", "Quantité incorrecte"
    HYGIENE_ISSUE = "HYGIENE_ISSUE", "Problème d'hygiène"
    MISLEADING_OFFER = "MISLEADING_OFFER", "Offre trompeuse"
    OTHER = "OTHER", "Autre"


class ReportStatus(models.TextChoices):
    OPEN = "OPEN", "Open"
    RESOLVED = "RESOLVED", "Resolved"
    DISMISSED = "DISMISSED", "Dismissed"
    ARCHIVED = "ARCHIVED", "Archived"


class SanctionType(models.TextChoices):
    MERCHANT_SUSPENSION = "MERCHANT_SUSPENSION", "Merchant suspension"
    ACCOUNT_SUSPENSION = "ACCOUNT_SUSPENSION", "Account suspension"
    REACTIVATION = "REACTIVATION", "Reactivation"


class DateCheckResult(models.TextChoices):
    PENDING = "PENDING", "Pending"
    MATCH = "MATCH", "Match"
    MISMATCH = "MISMATCH", "Mismatch"
    UNCERTAIN = "UNCERTAIN", "Uncertain"
    EXPIRED_DATE = "EXPIRED_DATE", "Expired date"


class DateCheckStatus(models.TextChoices):
    PENDING = "PENDING", "Pending"
    AUTO_DECIDED = "AUTO_DECIDED", "Auto decided"
    MANUAL_REVIEW = "MANUAL_REVIEW", "Manual review"
    APPROVED = "APPROVED", "Approved"
    REJECTED = "REJECTED", "Rejected"


class EligibleReservationStatus(models.TextChoices):
    CREATED = "CREATED", "Created"
    PICKED_UP = "PICKED_UP", "Picked up"
    CANCELLED = "CANCELLED", "Cancelled"
    EXPIRED = "EXPIRED", "Expired"
    REFUSED = "REFUSED", "Refused"


class VerificationRequest(models.Model):
    """Merchant/shop dossier snapshot mirrored from MS1 events (admin queue)."""

    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    shop_id = models.TextField(db_column="shopId", unique=True)
    user_id = models.TextField(db_column="userId")
    shop_name = models.TextField(db_column="shopName")
    address = models.TextField(db_column="address", null=True, blank=True)
    latitude = models.FloatField(db_column="latitude", null=True, blank=True)
    longitude = models.FloatField(db_column="longitude", null=True, blank=True)
    phone = models.TextField(db_column="phone", null=True, blank=True)
    documents = models.JSONField(db_column="documents", default=list)
    documents_count = models.IntegerField(db_column="documentsCount", default=0)
    status = PostgresEnumField(
        enum_type="VerificationStatus",
        max_length=20,
        choices=VerificationStatus.choices,
        default=VerificationStatus.PENDING,
        db_column="status",
    )
    rejection_reason = models.TextField(db_column="rejectionReason", null=True, blank=True)
    suspended_at = TimestampField(db_column="suspendedAt", null=True, blank=True)
    suspension_reason = models.TextField(db_column="suspensionReason", null=True, blank=True)
    decided_by = models.TextField(db_column="decidedBy", null=True, blank=True)
    decided_at = TimestampField(db_column="decidedAt", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "verification_requests"
        app_label = "trust"
        indexes = [
            models.Index(fields=["status"], name="vr_status_idx"),
            models.Index(fields=["suspended_at"], name="vr_suspended_at_idx"),
            models.Index(fields=["user_id"], name="vr_user_id_idx"),
        ]

    @property
    def is_suspended(self) -> bool:
        return bool(self.suspended_at) or self.status == VerificationStatus.SUSPENDED


class Report(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    shop_id = models.TextField(db_column="shopId")
    offer_id = models.TextField(db_column="offerId", null=True, blank=True)
    reservation_id = models.TextField(db_column="reservationId", null=True, blank=True)
    reporter_id = models.TextField(db_column="reporterId")
    reporter_email = models.TextField(db_column="reporterEmail", null=True, blank=True)
    reporter_name = models.TextField(db_column="reporterName", null=True, blank=True)
    reason = PostgresEnumField(
        enum_type="ReportReason",
        max_length=32,
        choices=ReportReason.choices,
        db_column="reason",
    )
    description = models.TextField(db_column="description")
    photo_url = models.TextField(db_column="photoUrl", null=True, blank=True)
    status = PostgresEnumField(
        enum_type="ReportStatus",
        max_length=20,
        choices=ReportStatus.choices,
        default=ReportStatus.OPEN,
        db_column="status",
    )
    resolution_note = models.TextField(db_column="resolutionNote", null=True, blank=True)
    resolved_by = models.TextField(db_column="resolvedBy", null=True, blank=True)
    resolved_at = TimestampField(db_column="resolvedAt", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "reports"
        app_label = "trust"
        indexes = [
            models.Index(fields=["reporter_id", "shop_id", "status"], name="rep_reporter_shop_status_idx"),
            models.Index(fields=["shop_id", "status"], name="reports_shop_status_idx"),
            models.Index(fields=["reporter_id"], name="reports_reporter_id_idx"),
        ]


class Sanction(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    target_type = models.TextField(db_column="targetType")  # "SHOP" | "ACCOUNT"
    target_id = models.TextField(db_column="targetId")  # shopId or userId
    user_id = models.TextField(db_column="userId", null=True, blank=True)
    type = PostgresEnumField(
        enum_type="SanctionType",
        max_length=32,
        choices=SanctionType.choices,
        db_column="type",
    )
    reason = models.TextField(db_column="reason")
    automatic = models.BooleanField(db_column="automatic", default=False)
    report_count = models.IntegerField(db_column="reportCount", null=True, blank=True)
    issued_by = models.TextField(db_column="issuedBy")  # adminId or "SYSTEM"
    active = models.BooleanField(db_column="active", default=True)
    lifted_by = models.TextField(db_column="liftedBy", null=True, blank=True)
    lifted_at = TimestampField(db_column="liftedAt", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )

    class Meta:
        db_table = "sanctions"
        app_label = "trust"
        indexes = [
            models.Index(fields=["target_id", "active"], name="sanctions_target_active_idx"),
        ]


class ModerationLog(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    actor_id = models.TextField(db_column="actorId")  # admin userId or "SYSTEM"
    actor_role = models.TextField(db_column="actorRole", default="ADMIN")
    action = models.TextField(db_column="action")
    target_type = models.TextField(db_column="targetType")
    target_id = models.TextField(db_column="targetId")
    reason = models.TextField(db_column="reason", null=True, blank=True)
    metadata = models.JSONField(db_column="metadata", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )

    class Meta:
        db_table = "moderation_logs"
        app_label = "trust"
        indexes = [
            models.Index(fields=["action", "created_at"], name="mod_logs_action_created_idx"),
            models.Index(fields=["actor_id", "created_at"], name="mod_logs_actor_created_idx"),
            models.Index(fields=["target_type", "target_id", "created_at"], name="mod_logs_target_created_idx"),
            models.Index(fields=["created_at"], name="moderation_logs_created_at_idx"),
        ]


class DateCheck(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    offer_id = models.TextField(db_column="offerId", unique=True)
    shop_id = models.TextField(db_column="shopId")
    verification_event_id = models.TextField(db_column="verificationEventId", null=True, blank=True)
    title = models.TextField(db_column="title", null=True, blank=True)
    typed_date = models.TextField(db_column="typedDate")
    photo_url = models.TextField(db_column="photoUrl")
    extracted_date = models.TextField(db_column="extractedDate", null=True, blank=True)
    raw_ocr_text = models.TextField(db_column="rawOcrText", null=True, blank=True)
    confidence = models.FloatField(db_column="confidence", null=True, blank=True)
    result = PostgresEnumField(
        enum_type="DateCheckResult",
        max_length=20,
        choices=DateCheckResult.choices,
        default=DateCheckResult.PENDING,
        db_column="result",
    )
    status = PostgresEnumField(
        enum_type="DateCheckStatus",
        max_length=20,
        choices=DateCheckStatus.choices,
        default=DateCheckStatus.PENDING,
        db_column="status",
    )
    decided_by = models.TextField(db_column="decidedBy", null=True, blank=True)
    decision_note = models.TextField(db_column="decisionNote", null=True, blank=True)
    decided_at = TimestampField(db_column="decidedAt", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "date_checks"
        app_label = "trust"
        indexes = [
            models.Index(fields=["status"], name="date_checks_status_idx"),
            models.Index(fields=["shop_id"], name="date_checks_shop_id_idx"),
        ]


class Review(models.Model):
    id = models.TextField(primary_key=True, default=generate_uuid, editable=False)
    reservation_id = models.TextField(db_column="reservationId", unique=True)
    customer_id = models.TextField(db_column="customerId")
    customer_name = models.TextField(db_column="customerName", null=True, blank=True)
    shop_id = models.TextField(db_column="shopId")
    offer_id = models.TextField(db_column="offerId", null=True, blank=True)
    rating = models.IntegerField(db_column="rating")
    comment = models.TextField(db_column="comment", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "reviews"
        app_label = "trust"
        indexes = [
            models.Index(fields=["shop_id", "created_at"], name="reviews_shop_created_idx"),
            models.Index(fields=["customer_id"], name="reviews_customer_id_idx"),
        ]


class EligibleReservation(models.Model):
    reservation_id = models.TextField(db_column="reservationId", primary_key=True)
    customer_id = models.TextField(db_column="customerId")
    customer_email = models.TextField(db_column="customerEmail", null=True, blank=True)
    customer_name = models.TextField(db_column="customerName", null=True, blank=True)
    shop_id = models.TextField(db_column="shopId")
    offer_id = models.TextField(db_column="offerId")
    status = PostgresEnumField(
        enum_type="EligibleReservationStatus",
        max_length=20,
        choices=EligibleReservationStatus.choices,
        default=EligibleReservationStatus.CREATED,
        db_column="status",
    )
    picked_up = models.BooleanField(db_column="pickedUp", default=False)
    completed_at = TimestampField(db_column="completedAt", null=True, blank=True)
    created_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="createdAt",
    )
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "eligible_reservations"
        app_label = "trust"
        indexes = [
            models.Index(fields=["customer_id", "shop_id", "picked_up"], name="elr_cust_shop_pickup_idx"),
            models.Index(fields=["customer_id", "shop_id", "status"], name="elr_cust_shop_status_idx"),
        ]


class ShopRating(models.Model):
    shop_id = models.TextField(db_column="shopId", primary_key=True)
    average_rating = models.FloatField(db_column="averageRating", default=0)
    total_reviews = models.IntegerField(db_column="totalReviews", default=0)
    updated_at = TimestampField(auto_now=True, db_column="updatedAt")

    class Meta:
        db_table = "shop_ratings"
        app_label = "trust"


class ProcessedEvent(models.Model):
    event_id = models.TextField(db_column="eventId", primary_key=True)
    event_type = models.TextField(db_column="eventType")
    processed_at = TimestampField(
        default=timezone.now, db_default=current_timestamp(), editable=False,
        db_column="processedAt",
    )

    class Meta:
        db_table = "processed_events"
        app_label = "trust"
