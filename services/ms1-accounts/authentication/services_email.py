"""Vérification d'adresse e-mail : code 6 chiffres, TTL 10 min, 5 essais."""
from __future__ import annotations

import secrets
from datetime import timedelta

from django.db import transaction
from django.utils import timezone

from accounts.models import log_audit
from authentication.models import AuthChallenge, ChallengePurpose, ChallengeStatus
from ops.errors import BadRequestError, RateLimitError
from ops.events import bus
from ops.hashing import constant_time_compare, hash_string


def initiate_email_verification(user_id, email: str, locale: str = "fr") -> None:
    normalized = email.lower().strip()
    email_hash = hash_string(normalized)

    AuthChallenge.objects.filter(
        user_id=str(user_id),
        purpose=ChallengePurpose.EMAIL_VERIFY,
        status=ChallengeStatus.PENDING,
    ).update(status=ChallengeStatus.EXPIRED)

    code = f"{secrets.randbelow(900000) + 100000:06d}"
    AuthChallenge.objects.create(
        user_id=str(user_id),
        email=normalized,
        email_hash=email_hash,
        purpose=ChallengePurpose.EMAIL_VERIFY,
        code_hash=hash_string(code),
        expires_at=timezone.now() + timedelta(minutes=10),
        status=ChallengeStatus.PENDING,
        attempts=0,
        max_attempts=5,
    )

    bus.publish(
        "email.send",
        {
            "eventId": f"evt-email-verify-{int(timezone.now().timestamp() * 1000)}-{user_id}",
            "to": normalized,
            "template": "verify",
            "locale": locale,
            "data": {"code": code},
            "code": code,
        },
    )


def verify_email(user_id, code: str) -> bool:
    challenge = (
        AuthChallenge.objects.filter(
            user_id=str(user_id),
            purpose=ChallengePurpose.EMAIL_VERIFY,
            status=ChallengeStatus.PENDING,
        )
        .order_by("-created_at")
        .first()
    )

    if challenge is None or challenge.expires_at <= timezone.now():
        if challenge is not None:
            AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.EXPIRED)
        raise BadRequestError("Code de vérification invalide ou expiré.")

    if challenge.attempts >= (challenge.max_attempts or 5):
        AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.FAILED)
        raise BadRequestError(
            "Nombre maximal de tentatives dépassé. Veuillez demander un nouveau code."
        )

    if not constant_time_compare(hash_string(code), challenge.code_hash):
        AuthChallenge.objects.filter(id=challenge.id).update(attempts=challenge.attempts + 1)
        left = (challenge.max_attempts or 5) - (challenge.attempts + 1)
        raise BadRequestError(f"Code de vérification incorrect. Tentatives restantes : {left}")

    from accounts.models import User

    verified_at = timezone.now()
    with transaction.atomic():
        user = User.objects.select_for_update().filter(id=str(user_id)).first()
        if user is None:
            raise BadRequestError("Utilisateur introuvable.")
        update_fields = ["email_verified_at"]
        user.email_verified_at = verified_at
        if user.pending_email and challenge.email == user.pending_email:
            user.email = user.pending_email
            user.pending_email = None
            update_fields.extend(["email", "pending_email"])
        user.save(update_fields=update_fields)
        AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.VERIFIED)

    log_audit(
        user_id=str(user_id),
        action="EMAIL_VERIFIED",
        metadata={"email": challenge.email, "verifiedAt": verified_at.isoformat()},
    )
    return True


def resend_verification(user_id, locale: str = "fr") -> None:
    from accounts.models import User

    user = User.objects.filter(id=str(user_id)).first()
    target = (user.pending_email or user.email) if user else None
    if user is None or not target:
        raise BadRequestError("Aucune adresse e-mail associée à ce compte.")

    one_hour_ago = timezone.now() - timedelta(hours=1)
    count = AuthChallenge.objects.filter(
        user_id=str(user_id),
        purpose=ChallengePurpose.EMAIL_VERIFY,
        created_at__gte=one_hour_ago,
    ).count()
    if count >= 3:
        raise RateLimitError(
            "Trop de demandes de renvoi de code. Veuillez patienter avant de réessayer "
            "(maximum 3 par heure)."
        )

    initiate_email_verification(user_id, target, locale)
