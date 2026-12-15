"""Défis d'authentification, refresh tokens et récupération de compte."""
from __future__ import annotations

import uuid

from django.db import models


class ChallengePurpose(models.TextChoices):
    LOGIN = "LOGIN", "Connexion"
    REGISTER = "REGISTER", "Inscription"
    CHANGE_PHONE = "CHANGE_PHONE", "Changement de numéro"
    CONFIRM_SENSITIVE = "CONFIRM_SENSITIVE", "Confirmation sensible"
    EMAIL_VERIFY = "EMAIL_VERIFY", "Vérification e-mail"
    RECOVER_PHONE = "RECOVER_PHONE", "Récupération de numéro"


class ChallengeStatus(models.TextChoices):
    PENDING = "PENDING", "En attente"
    VERIFIED = "VERIFIED", "Vérifié"
    EXPIRED = "EXPIRED", "Expiré"
    FAILED = "FAILED", "Échoué"


class AuthChallenge(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    phone = models.CharField(max_length=20, null=True, blank=True)
    email = models.EmailField(null=True, blank=True)
    email_hash = models.CharField(max_length=64, null=True, blank=True)
    purpose = models.CharField(max_length=32, choices=ChallengePurpose.choices)
    nonce_hash = models.CharField(max_length=64, null=True, blank=True)
    code_hash = models.CharField(max_length=64, null=True, blank=True)
    expires_at = models.DateTimeField()
    attempts = models.IntegerField(default=0)
    max_attempts = models.IntegerField(default=5)
    status = models.CharField(
        max_length=16, choices=ChallengeStatus.choices, default=ChallengeStatus.PENDING
    )
    user = models.ForeignKey(
        "accounts.User",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="challenges",
        db_column="user_id",
    )
    new_phone = models.CharField(max_length=20, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "auth_challenges"
        indexes = [
            models.Index(fields=["phone", "purpose"]),
            models.Index(fields=["email_hash", "purpose"]),
            models.Index(fields=["nonce_hash"]),
        ]


class RecoveryAttempt(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email_hash = models.CharField(max_length=64)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "recovery_attempts"
        indexes = [models.Index(fields=["email_hash", "created_at"])]


class RecoveryToken(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    token_hash = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(
        "accounts.User",
        on_delete=models.CASCADE,
        related_name="recovery_tokens",
        db_column="user_id",
    )
    email = models.EmailField()
    scope = models.CharField(max_length=32, default="rebind-phone")
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "recovery_tokens"
        indexes = [models.Index(fields=["token_hash"]), models.Index(fields=["user"])]


class RefreshToken(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    token_hash = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(
        "accounts.User",
        on_delete=models.CASCADE,
        related_name="sessions",
        db_column="user_id",
    )
    device = models.CharField(max_length=255, null=True, blank=True)
    user_agent = models.TextField(null=True, blank=True)
    ip_address = models.CharField(max_length=64, null=True, blank=True)
    revoked = models.BooleanField(default=False)
    expires_at = models.DateTimeField()
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "refresh_tokens"
        indexes = [models.Index(fields=["user"])]
