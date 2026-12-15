"""Récupération de compte par e-mail (anti-énumération, délai commerçant 24h)."""
from __future__ import annotations

import logging
import secrets
import threading
from datetime import timedelta

from django.conf import settings
from django.db import close_old_connections, transaction
from django.utils import timezone

from accounts.models import User, log_audit
from authentication.models import (
    AuthChallenge,
    ChallengePurpose,
    ChallengeStatus,
    RecoveryAttempt,
    RecoveryToken,
    RefreshToken,
)
from authentication.services_challenge import create_auth_challenge
from ops.hashing import constant_time_compare, hash_string
from ops.errors import (
    ApiError,
    BadRequestError,
    ConflictError,
    NotFoundError,
    RateLimitError,
    UnauthorizedError,
)
from ops.events import bus
from ops.passwords import validate_password_strength
from ops.phone import is_valid_algerian_e164, normalize_to_e164

logger = logging.getLogger(__name__)


def start_recovery(email: str, locale: str = "fr") -> dict:
    normalized = email.lower().strip()
    email_hash = hash_string(normalized)

    one_day_ago = timezone.now() - timedelta(hours=24)
    recent = RecoveryAttempt.objects.filter(
        email_hash=email_hash, created_at__gte=one_day_ago
    ).count()
    if recent >= 3:
        raise RateLimitError(
            "Trop de demandes de récupération pour cette adresse e-mail. "
            "Veuillez réessayer dans 24 heures."
        )
    RecoveryAttempt.objects.create(email_hash=email_hash)

    threading.Thread(
        target=_process_recovery_async,
        args=(normalized, email_hash, locale),
        daemon=True,
    ).start()

    return {
        "message": "Si un compte actif existe avec cet e-mail, un code de récupération a été envoyé."
    }


def _process_recovery_async(normalized: str, email_hash: str, locale: str) -> None:
    close_old_connections()
    try:
        user = User.objects.filter(
            email__iexact=normalized,
            status="ACTIVE",
            email_verified_at__isnull=False,
        ).first()
        if user is None:
            return

        AuthChallenge.objects.filter(
            email_hash=email_hash,
            purpose=ChallengePurpose.RECOVER_PHONE,
            status=ChallengeStatus.PENDING,
        ).update(status=ChallengeStatus.EXPIRED)

        code = f"{secrets.randbelow(900000) + 100000:06d}"
        AuthChallenge.objects.create(
            user_id=str(user.id),
            email=normalized,
            email_hash=email_hash,
            purpose=ChallengePurpose.RECOVER_PHONE,
            code_hash=hash_string(code),
            expires_at=timezone.now() + timedelta(minutes=15),
            status=ChallengeStatus.PENDING,
            attempts=0,
            max_attempts=5,
        )

        bus.publish(
            "email.send",
            {
                "eventId": f"evt-recovery-{int(timezone.now().timestamp() * 1000)}-{user.id}",
                "to": normalized,
                "template": "recovery",
                "locale": locale,
                "data": {"code": code},
                "code": code,
            },
        )
        log_audit(
            user_id=str(user.id),
            action="PHONE_RECOVERY_STARTED",
            metadata={"method": "email"},
        )
    except Exception:  # noqa: BLE001
        logger.exception("Erreur traitement asynchrone de récupération")
    finally:
        close_old_connections()


def verify_recovery(email: str, code: str) -> dict:
    normalized = email.lower().strip()
    email_hash = hash_string(normalized)

    challenge = (
        AuthChallenge.objects.filter(
            email_hash=email_hash,
            purpose=ChallengePurpose.RECOVER_PHONE,
            status=ChallengeStatus.PENDING,
        )
        .order_by("-created_at")
        .first()
    )
    if challenge is None or challenge.expires_at <= timezone.now():
        if challenge is not None:
            AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.EXPIRED)
        raise BadRequestError("Code de récupération invalide ou expiré.")

    if challenge.attempts >= (challenge.max_attempts or 5):
        AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.FAILED)
        raise BadRequestError(
            "Nombre maximal de tentatives dépassé. Veuillez refaire une demande."
        )

    if not constant_time_compare(hash_string(code), challenge.code_hash):
        AuthChallenge.objects.filter(id=challenge.id).update(attempts=challenge.attempts + 1)
        left = (challenge.max_attempts or 5) - (challenge.attempts + 1)
        raise BadRequestError(f"Code de récupération incorrect. Tentatives restantes : {left}")

    if not challenge.user_id:
        raise BadRequestError("Défi de récupération orphelin.")

    raw_token = secrets.token_hex(32)
    with transaction.atomic():
        AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.VERIFIED)
        RecoveryToken.objects.create(
            token_hash=hash_string(raw_token),
            user_id=str(challenge.user_id),
            email=normalized,
            scope="phone_recovery",
            expires_at=timezone.now() + timedelta(minutes=15),
        )

    log_audit(
        user_id=str(challenge.user_id),
        action="PHONE_RECOVERY_CODE_VERIFIED",
        metadata={"method": "email"},
    )
    return {"recoveryToken": raw_token}


def start_rebind_phone(recovery_token: str, new_phone: str) -> dict:
    token_record = RecoveryToken.objects.filter(token_hash=hash_string(recovery_token)).first()
    if (
        token_record is None
        or token_record.used_at is not None
        or token_record.expires_at <= timezone.now()
        or token_record.scope != "phone_recovery"
    ):
        raise UnauthorizedError("Token de récupération invalide ou expiré.")

    normalized = normalize_to_e164(new_phone)
    if not normalized or not is_valid_algerian_e164(normalized):
        raise BadRequestError(
            "Numéro de téléphone invalide. Les numéros algériens (+213 5/6/7) sont requis."
        )

    existing = User.objects.filter(phone_e164=normalized).first()
    if existing is not None and str(existing.id) != str(token_record.user_id):
        raise ConflictError(
            "Ce numéro de téléphone est déjà associé à un autre compte.",
            code="PHONE_ALREADY_IN_USE",
        )

    if not bus.is_broker_up():
        raise ApiError(
            "Le service de messagerie (broker) est indisponible.",
            code="BROKER_UNAVAILABLE",
            status_code=503,
        )

    challenge = create_auth_challenge(
        normalized, ChallengePurpose.RECOVER_PHONE, token_record.user_id
    )
    bus.publish(
        "telegram.challenge.created",
        {
            "challengeId": challenge["challengeId"],
            "nonceHash": challenge["nonceHash"],
            "phone": normalized,
            "expiresAt": challenge["expiresAt"],
        },
        expiration_ms=600_000,
    )
    return {
        "challengeId": challenge["challengeId"],
        "deepLink": challenge["deepLink"],
        "expiresAt": challenge["expiresAt"],
    }


def complete_phone_recovery(
    user_id,
    new_phone: str,
    telegram_user_id: str | None = None,
    telegram_chat_id: str | None = None,
) -> dict:
    user = User.objects.select_related("shop").filter(id=str(user_id)).first()
    if user is None:
        raise NotFoundError("Utilisateur introuvable pour la récupération.")

    shop = getattr(user, "shop", None)
    is_approved_merchant = (
        "MERCHANT" in (user.roles or [])
        and shop is not None
        and shop.verification_status == "APPROVED"
        and settings.RECOVERY_MERCHANT_DELAY_HOURS > 0
    )

    pending_activate_at = None
    if is_approved_merchant:
        pending_activate_at = timezone.now() + timedelta(
            hours=settings.RECOVERY_MERCHANT_DELAY_HOURS
        )
        User.objects.filter(id=user.id).update(
            pending_phone=new_phone, pending_phone_activate_at=pending_activate_at
        )
        if user.email:
            bus.publish(
                "email.send",
                {
                    "eventId": f"evt-recovery-pending-{int(timezone.now().timestamp() * 1000)}-{user.id}",
                    "to": user.email,
                    "template": "phone-change-pending",
                    "delayHours": settings.RECOVERY_MERCHANT_DELAY_HOURS,
                    "data": {"delayHours": settings.RECOVERY_MERCHANT_DELAY_HOURS},
                },
            )
    else:
        User.objects.filter(id=user.id).update(
            phone_e164=new_phone,
            telegram_user_id=telegram_user_id or user.telegram_user_id,
            telegram_chat_id=telegram_chat_id or user.telegram_chat_id,
            telegram_blocked=False,
        )
        if user.email:
            bus.publish(
                "email.send",
                {
                    "eventId": f"evt-recovery-complete-{int(timezone.now().timestamp() * 1000)}-{user.id}",
                    "to": user.email,
                    "template": "phone-changed",
                    "data": {},
                },
            )

    RefreshToken.objects.filter(user_id=user.id).update(revoked=True)
    RecoveryToken.objects.filter(user_id=user.id, used_at__isnull=True).update(
        used_at=timezone.now()
    )
    log_audit(
        user_id=str(user.id),
        action="PHONE_RECOVERED",
        metadata={
            "newPhone": new_phone,
            "isMerchantDelay": is_approved_merchant,
            "pendingActivateAt": pending_activate_at.isoformat() if pending_activate_at else None,
        },
    )
    return {
        "success": True,
        "isMerchantDelay": is_approved_merchant,
        "pendingPhoneActivateAt": pending_activate_at,
    }


def check_and_apply_pending_phone(user_id) -> bool:
    user = User.objects.filter(id=str(user_id)).first()
    if (
        user
        and user.pending_phone
        and user.pending_phone_activate_at
        and timezone.now() >= user.pending_phone_activate_at
    ):
        activated = user.pending_phone
        User.objects.filter(id=user.id).update(
            phone_e164=activated,
            pending_phone=None,
            pending_phone_activate_at=None,
        )
        log_audit(
            user_id=str(user.id),
            action="PHONE_CHANGE_ACTIVATED",
            metadata={"activatedPhone": activated},
        )
        if user.email:
            bus.publish(
                "email.send",
                {
                    "eventId": f"evt-phone-activated-{int(timezone.now().timestamp() * 1000)}-{user.id}",
                    "to": user.email,
                    "template": "phone-changed",
                    "data": {},
                },
            )
        return True
    return False


# ---------------------------------------------------------------------------
# Réinitialisation de mot de passe par LIEN e-mail (page /reset-password)
# ---------------------------------------------------------------------------

PASSWORD_RESET_TTL = timedelta(hours=1)
PASSWORD_RESET_SCOPE = "password_reset"


def start_password_reset(email: str, locale: str = "fr") -> dict:
    """Demande un lien de réinitialisation (réponse générique anti-énumération).

    Seul le hash du token aléatoire est stocké (scope ``password_reset``,
    validité 1 heure, usage unique) ; le lien part en e-mail via MS5.
    """
    normalized = email.lower().strip()
    email_hash = hash_string(normalized)

    one_day_ago = timezone.now() - timedelta(hours=24)
    recent = RecoveryAttempt.objects.filter(
        email_hash=email_hash, created_at__gte=one_day_ago
    ).count()
    if recent >= 3:
        raise RateLimitError(
            "Trop de demandes de réinitialisation pour cette adresse e-mail. "
            "Veuillez réessayer dans 24 heures."
        )
    RecoveryAttempt.objects.create(email_hash=email_hash)

    # Traitement synchrone (DB + publication RabbitMQ uniquement) : l'envoi
    # SMTP lui-même reste asynchrone dans MS5. La réponse reste générique.
    _process_password_reset(normalized, locale)

    return {
        "message": "Si un compte existe avec cet e-mail, un lien de réinitialisation vient d'être envoyé."
    }


def _process_password_reset(normalized: str, locale: str) -> None:
    try:
        user = User.objects.filter(email__iexact=normalized, status="ACTIVE").first()
        if user is None or not user.email:
            return

        # Un nouveau lien invalide les précédents encore utilisables.
        RecoveryToken.objects.filter(
            user_id=user.id, scope=PASSWORD_RESET_SCOPE, used_at__isnull=True
        ).update(used_at=timezone.now())

        raw_token = secrets.token_urlsafe(32)
        RecoveryToken.objects.create(
            token_hash=hash_string(raw_token),
            user_id=str(user.id),
            email=normalized,
            scope=PASSWORD_RESET_SCOPE,
            expires_at=timezone.now() + PASSWORD_RESET_TTL,
        )

        frontend_url = (getattr(settings, "FRONTEND_URL", "") or "http://localhost:5173").rstrip("/")
        reset_url = f"{frontend_url}/reset-password?token={raw_token}"
        bus.publish(
            "email.send",
            {
                "eventId": f"evt-password-reset-{int(timezone.now().timestamp() * 1000)}-{user.id}",
                "to": normalized,
                "template": "password-reset",
                "locale": locale,
                "data": {"resetUrl": reset_url},
            },
        )
        log_audit(
            user_id=str(user.id),
            action="PASSWORD_RESET_REQUESTED",
            metadata={"method": "email-link"},
        )
    except Exception:  # noqa: BLE001
        logger.exception("Erreur traitement de réinitialisation de mot de passe")


def complete_password_reset(token: str, new_password: str) -> dict:
    """Applique le nouveau mot de passe si le token du lien est valide.

    Le mot de passe est validé AVANT consommation du token (une erreur de
    saisie ne brûle pas le lien). Succès : token marqué utilisé, autres
    tokens de récupération et toutes les sessions existantes révoquées.
    """
    if not isinstance(token, str) or not token.strip():
        raise BadRequestError("Lien de réinitialisation invalide ou expiré.")
    token_record = RecoveryToken.objects.filter(
        token_hash=hash_string(token.strip()), scope=PASSWORD_RESET_SCOPE
    ).first()
    if (
        token_record is None
        or token_record.used_at is not None
        or token_record.expires_at <= timezone.now()
    ):
        raise UnauthorizedError("Lien de réinitialisation invalide ou expiré. Veuillez refaire une demande.")

    validate_password_strength(new_password)

    now = timezone.now()
    with transaction.atomic():
        locked = RecoveryToken.objects.select_for_update().filter(id=token_record.id).first()
        if locked is None or locked.used_at is not None or locked.expires_at <= now:
            raise UnauthorizedError("Lien de réinitialisation invalide ou expiré. Veuillez refaire une demande.")
        user = User.objects.select_for_update().filter(id=locked.user_id).first()
        if user is None:
            raise UnauthorizedError("Lien de réinitialisation invalide ou expiré. Veuillez refaire une demande.")
        user.set_password(new_password)
        user.save(update_fields=["password"])
        RecoveryToken.objects.filter(id=locked.id).update(used_at=now)
        RecoveryToken.objects.filter(user_id=user.id, used_at__isnull=True).update(used_at=now)
        RefreshToken.objects.filter(user_id=user.id).update(revoked=True)

    log_audit(
        user_id=str(user.id),
        action="PASSWORD_RESET_COMPLETED",
        metadata={"method": "email-link"},
    )
    return {"success": True, "message": "Mot de passe réinitialisé avec succès."}
