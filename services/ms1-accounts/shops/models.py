"""Boutiques et documents justificatifs."""
from __future__ import annotations

import uuid

from django.db import models


class ShopStatus(models.TextChoices):
    PENDING = "PENDING", "En attente"
    APPROVED = "APPROVED", "Approuvée"
    REJECTED = "REJECTED", "Rejetée"
    SUSPENDED = "SUSPENDED", "Suspendue"


class DocumentType(models.TextChoices):
    COMMERCIAL_REGISTER = "COMMERCIAL_REGISTER", "Registre de commerce"
    TAX_ID = "TAX_ID", "NIF"
    STOREFRONT = "STOREFRONT", "Devanture"


class DocumentStatus(models.TextChoices):
    SUBMITTED = "SUBMITTED", "Soumis"
    VALIDATED = "VALIDATED", "Validé"
    REJECTED = "REJECTED", "Rejeté"


class Shop(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(
        "accounts.User",
        on_delete=models.CASCADE,
        related_name="shop",
        db_column="user_id",
    )
    name = models.CharField(max_length=255)
    description = models.TextField(null=True, blank=True)
    category = models.CharField(max_length=128, null=True, blank=True)
    registry_number = models.CharField(max_length=128, null=True, blank=True)
    address = models.TextField()
    latitude = models.FloatField(null=True, blank=True)
    longitude = models.FloatField(null=True, blank=True)
    phone = models.CharField(max_length=32)
    opening_hours = models.JSONField(null=True, blank=True)
    logo_url = models.CharField(max_length=512, null=True, blank=True)
    verification_status = models.CharField(
        max_length=16, choices=ShopStatus.choices, default=ShopStatus.PENDING
    )
    reject_reason = models.TextField(null=True, blank=True)
    suspension_reason = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "shops"
        indexes = [models.Index(fields=["latitude", "longitude"])]

    def __str__(self) -> str:
        return self.name


class ShopDocument(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    shop = models.ForeignKey(
        Shop, on_delete=models.CASCADE, related_name="documents", db_column="shop_id"
    )
    type = models.CharField(max_length=32, choices=DocumentType.choices)
    filename = models.CharField(max_length=255)
    original_name = models.CharField(max_length=255)
    mime_type = models.CharField(max_length=128)
    size = models.IntegerField()
    file_url = models.CharField(max_length=512, null=True, blank=True)
    storage_path = models.CharField(max_length=512, null=True, blank=True)
    file_data = models.BinaryField(null=True, blank=True)
    status = models.CharField(
        max_length=16, choices=DocumentStatus.choices, default=DocumentStatus.SUBMITTED
    )
    reason = models.TextField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "shop_documents"
        indexes = [models.Index(fields=["shop"])]
