"""Modèles MS1 : User personnalisé (AbstractBaseUser + PermissionsMixin + Groups), préférences, audit et comptes sociaux."""
from __future__ import annotations

import uuid

import bcrypt
from django.contrib.auth.models import AbstractBaseUser, BaseUserManager, Group, PermissionsMixin
from django.db import models
from django.db.utils import OperationalError, ProgrammingError
from django.utils import timezone


class Role(models.TextChoices):
    CUSTOMER = "CUSTOMER", "Client"
    MERCHANT = "MERCHANT", "Commerçant"
    ADMIN = "ADMIN", "Administrateur"


class UserStatus(models.TextChoices):
    ACTIVE = "ACTIVE", "Actif"
    DEACTIVATED = "DEACTIVATED", "Désactivé"
    SUSPENDED = "SUSPENDED", "Suspendu"
    DELETED = "DELETED", "Supprimé"


class SocialProvider(models.TextChoices):
    GOOGLE = "GOOGLE", "Google"
    APPLE = "APPLE", "Apple"


def default_roles() -> list[str]:
    return [Role.CUSTOMER]


class CompteManager(BaseUserManager):
    """Gestionnaire personnalisé pour créer des comptes standard et super-utilisateurs."""

    def create_user(
        self,
        email: str | None = None,
        password: str | None = None,
        **extra_fields,
    ) -> "User":
        normalized_email = self.normalize_email(email).lower() if email else None
        extra_fields.setdefault("roles", [Role.CUSTOMER])
        extra_fields.setdefault("active_mode", "customer")
        extra_fields.setdefault("status", UserStatus.ACTIVE)

        user = self.model(email=normalized_email, **extra_fields)
        if password:
            user.set_password(password)
        else:
            user.set_unusable_password()
        user.save(using=self._db)
        user.sync_groups()
        return user

    def create_superuser(
        self,
        email: str,
        password: str | None = None,
        **extra_fields,
    ) -> "User":
        if not email:
            raise ValueError("L'adresse email est obligatoire pour un super-utilisateur.")
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("roles", [Role.ADMIN])
        extra_fields.setdefault("active_mode", "customer")
        extra_fields.setdefault("email_verified_at", timezone.now())
        return self.create_user(email=email, password=password, **extra_fields)


class User(AbstractBaseUser, PermissionsMixin):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    phone_e164 = models.CharField(max_length=20, unique=True, null=True, blank=True)
    telegram_user_id = models.CharField(max_length=64, unique=True, null=True, blank=True)
    telegram_chat_id = models.CharField(max_length=64, null=True, blank=True)
    telegram_blocked = models.BooleanField(default=False)
    roles = models.JSONField(default=default_roles)
    active_mode = models.CharField(max_length=16, default="customer")
    status = models.CharField(
        max_length=16, choices=UserStatus.choices, default=UserStatus.ACTIVE
    )
    email = models.EmailField(unique=True, null=True, blank=True)
    password = models.CharField(
        max_length=128, db_column="password_hash", blank=True, default=""
    )
    email_verified_at = models.DateTimeField(null=True, blank=True)
    pending_phone = models.CharField(max_length=20, null=True, blank=True)
    pending_phone_activate_at = models.DateTimeField(null=True, blank=True)
    pending_email = models.EmailField(null=True, blank=True)
    full_name = models.CharField(max_length=255, null=True, blank=True)
    avatar_id = models.CharField(max_length=64, unique=True, null=True, blank=True)
    avatar_url = models.CharField(max_length=255, null=True, blank=True)
    avatar_data = models.BinaryField(null=True, blank=True)
    avatar_mime = models.CharField(max_length=64, null=True, blank=True)
    is_staff = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    deleted_at = models.DateTimeField(null=True, blank=True)

    objects = CompteManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = ["full_name"]

    class Meta:
        db_table = "users"
        indexes = [models.Index(fields=["email"])]

    def sync_groups(self) -> None:
        """Associe automatiquement l'utilisateur aux groupes Django correspondant à ses rôles."""
        try:
            target_groups = []
            for role_name in self.roles or [Role.CUSTOMER]:
                group, _ = Group.objects.get_or_create(name=str(role_name))
                target_groups.append(group)
            self.groups.set(target_groups)
        except (OperationalError, ProgrammingError):
            pass

    def has_role(self, role: str) -> bool:
        return role in (self.roles or [])

    def check_password(self, raw_password: str) -> bool:
        if raw_password and self.password and self.password.startswith(("$2a$", "$2b$", "$2y$")):
            try:
                return bcrypt.checkpw(raw_password.encode("utf-8"), self.password.encode("utf-8"))
            except ValueError:
                return False
        return super().check_password(raw_password)

    def __str__(self) -> str:
        return self.full_name or self.email or self.phone_e164 or str(self.id)


class UserPreferences(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.OneToOneField(
        User, on_delete=models.CASCADE, related_name="preferences", db_column="user_id"
    )
    preferred_location = models.CharField(max_length=255, null=True, blank=True)
    # Coordonnées de la localisation préférée : sans elles, un autre
    # navigateur ne peut que réutiliser le libellé serveur avec une position
    # locale arbitraire (ou l'IP approximative) — d'où des affichages
    # différents pour le même compte selon le navigateur.
    preferred_latitude = models.FloatField(null=True, blank=True)
    preferred_longitude = models.FloatField(null=True, blank=True)
    search_radius_km = models.IntegerField(default=10)
    push_enabled = models.BooleanField(default=True)
    telegram_notifications = models.BooleanField(default=True)
    email_notifications = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "user_preferences"


class AuditLog(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    user = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="audit_logs",
        db_column="user_id",
    )
    action = models.CharField(max_length=128)
    ip_address = models.CharField(max_length=64, null=True, blank=True)
    user_agent = models.TextField(null=True, blank=True)
    metadata = models.JSONField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "audit_logs"
        indexes = [models.Index(fields=["action"]), models.Index(fields=["user"])]


class SocialAccount(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    provider = models.CharField(max_length=16, choices=SocialProvider.choices)
    provider_user_id = models.CharField(max_length=255)
    user = models.ForeignKey(
        User,
        on_delete=models.CASCADE,
        related_name="social_accounts",
        db_column="user_id",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "social_accounts"
        constraints = [
            models.UniqueConstraint(
                fields=["provider", "provider_user_id"], name="uniq_social_provider_id"
            )
        ]


def log_audit(
    *,
    user=None,
    user_id=None,
    action: str,
    ip_address: str | None = None,
    user_agent: str | None = None,
    metadata: dict | None = None,
) -> AuditLog:
    return AuditLog.objects.create(
        user_id=str(user.id) if user is not None else user_id,
        action=action,
        ip_address=ip_address,
        user_agent=user_agent,
        metadata=metadata,
        created_at=timezone.now(),
    )
