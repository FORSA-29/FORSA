"""Défis Telegram : création, statut public et vérification du code OTP."""
from __future__ import annotations

import secrets
import threading
from collections import OrderedDict
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from authentication.models import AuthChallenge, ChallengePurpose, ChallengeStatus
from ops.errors import BadRequestError, NotFoundError
from ops.hashing import constant_time_compare, hash_string
from ops.phone import is_valid_algerian_e164, normalize_to_e164

CHALLENGE_TTL = timedelta(minutes=10)
CODE_TTL = timedelta(minutes=5)

_code_cache: OrderedDict[str, str] = OrderedDict()
_code_cache_lock = threading.Lock()


def cache_challenge_code(challenge_id: str, code: str) -> None:
    with _code_cache_lock:
        _code_cache[str(challenge_id)] = code
        _code_cache.move_to_end(str(challenge_id))
        while len(_code_cache) > 2000:
            _code_cache.popitem(last=False)


def create_auth_challenge(
    raw_phone: str,
    purpose: str = ChallengePurpose.LOGIN,
    user_id=None,
    new_phone: str | None = None,
) -> dict:
    phone = normalize_to_e164(raw_phone)
    if not phone or not is_valid_algerian_e164(phone):
        raise BadRequestError(
            "Numéro de téléphone mobile algérien invalide (+213 5/6/7 xx xx xx)."
        )

    nonce = secrets.token_hex(16)
    nonce_hash = hash_string(nonce)
    expires_at = timezone.now() + CHALLENGE_TTL

    challenge = AuthChallenge.objects.create(
        phone=phone,
        purpose=purpose,
        nonce_hash=nonce_hash,
        expires_at=expires_at,
        attempts=0,
        status=ChallengeStatus.PENDING,
        user_id=str(user_id) if user_id else None,
        new_phone=normalize_to_e164(new_phone) if new_phone else None,
    )

    bot = settings.TELEGRAM_BOT_USERNAME or "forsa_auth_bot"
    return {
        "challengeId": str(challenge.id),
        "nonce": nonce,
        "nonceHash": nonce_hash,
        "deepLink": f"https://t.me/{bot}?start={nonce}",
        "expiresAt": expires_at,
        "phone": phone,
    }


def get_challenge_status(challenge_id: str) -> dict:
    challenge = AuthChallenge.objects.filter(id=challenge_id).first()
    if challenge is None:
        raise NotFoundError("Défi d'authentification introuvable.")

    current_status = challenge.status
    if current_status == ChallengeStatus.PENDING and challenge.expires_at <= timezone.now():
        current_status = ChallengeStatus.EXPIRED
        AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.EXPIRED)

    with _code_cache_lock:
        auto_code = _code_cache.get(str(challenge.id))

    payload = {
        "id": str(challenge.id),
        "status": current_status,
        "codeSent": bool(challenge.code_hash),
        "expiresAt": challenge.expires_at,
    }
    if auto_code:
        payload["autoCode"] = auto_code
    return payload


def verify_auth_challenge(challenge_id: str, input_code: str) -> dict:
    challenge = AuthChallenge.objects.filter(id=challenge_id).first()
    if challenge is None:
        raise NotFoundError("Défi d'authentification introuvable.")

    now = timezone.now()
    if challenge.status == ChallengeStatus.VERIFIED:
        raise BadRequestError("Ce défi a déjà été validé et consommé.")
    if challenge.status == ChallengeStatus.FAILED:
        raise BadRequestError(
            "Ce défi a été verrouillé suite à un trop grand nombre d'essais."
        )
    if challenge.status == ChallengeStatus.EXPIRED or challenge.expires_at <= now:
        if challenge.status != ChallengeStatus.EXPIRED:
            AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.EXPIRED)
        raise BadRequestError("Ce code a expiré. Veuillez relancer la vérification.")
    if challenge.attempts >= 5:
        AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.FAILED)
        raise BadRequestError("Nombre maximal de tentatives dépassé. Défi verrouillé.")
    if not challenge.code_hash:
        raise BadRequestError(
            "Aucun code n'a encore été envoyé sur Telegram pour ce défi."
        )

    input_hash = hash_string(input_code.strip())
    if not constant_time_compare(input_hash, challenge.code_hash):
        attempts = challenge.attempts + 1
        failed = attempts >= 5
        AuthChallenge.objects.filter(id=challenge.id).update(
            attempts=attempts,
            status=ChallengeStatus.FAILED if failed else ChallengeStatus.PENDING,
        )
        if failed:
            raise BadRequestError("Code incorrect. Trop de tentatives : défi verrouillé.")
        raise BadRequestError(f"Code incorrect. {max(0, 5 - attempts)} essai(s) restant(s).")

    AuthChallenge.objects.filter(id=challenge.id).update(
        status=ChallengeStatus.VERIFIED, attempts=challenge.attempts + 1
    )
    challenge.refresh_from_db()
    return {"success": True, "challenge": challenge}
