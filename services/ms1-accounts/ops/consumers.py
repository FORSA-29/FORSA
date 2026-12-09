"""Consommateurs RabbitMQ de MS1 : contact Telegram, rejets, modération boutiques."""
from __future__ import annotations

import logging
import secrets
import threading
from datetime import timedelta

from django.conf import settings
from django.db import IntegrityError, close_old_connections, transaction
from django.utils import timezone

from accounts.models import User, log_audit
from authentication.models import AuthChallenge, ChallengePurpose, ChallengeStatus
from authentication.services_challenge import cache_challenge_code
from authentication.services_recovery import complete_phone_recovery
from ops.events import bus, consume_queue
from ops.hashing import hash_string
from ops.phone import mask_phone
from shops.models import Shop, ShopStatus

logger = logging.getLogger(__name__)

QUEUE_CONTACT_RECEIVED = "q.ms1-accounts.telegram.contact.received"
QUEUE_CONTACT_REJECTED = "q.ms1-accounts.telegram.contact.rejected"
QUEUE_MERCHANT_EVENTS = "q.ms1-accounts.merchant.events"
QUEUE_ACCOUNT_EVENTS = "q.ms1-accounts.account.events"

# MS4 publie ``user.suspended`` / ``user.reactivated`` (comptes sans boutique).
# ``account.*`` reste accepté comme alias historique (et pour MS2/MS5).
ACCOUNT_SUSPENDED_EVENTS = ("account.suspended", "user.suspended")
ACCOUNT_REACTIVATED_EVENTS = ("account.reactivated", "user.reactivated")
ACCOUNT_EVENT_TYPES = ACCOUNT_SUSPENDED_EVENTS + ACCOUNT_REACTIVATED_EVENTS


def _payload(event: dict) -> dict:
    return event.get("payload") or event.get("data") or {}


def _send_telegram_message(chat_id: str, text: str) -> None:
    try:
        bus.publish("telegram.send.message", {"chatId": str(chat_id), "text": text})
    except Exception as exc:  # noqa: BLE001
        logger.warning("Publication telegram.send.message impossible: %s", exc)


def _publish_silent(name: str, payload: dict) -> None:
    try:
        bus.publish(name, payload)
    except Exception as exc:  # noqa: BLE001
        logger.warning("[MS1-RabbitMQ] Publish %s impossible: %s", name, exc)


def handle_telegram_contact(event: dict) -> None:
    close_old_connections()
    try:
        _handle_telegram_contact(event)
    finally:
        close_old_connections()


def _handle_telegram_contact(event: dict) -> None:
    payload = _payload(event)
    challenge_id = payload.get("challengeId")
    if not challenge_id:
        return

    challenge = AuthChallenge.objects.select_related("user").filter(id=challenge_id).first()
    if (
        challenge is None
        or challenge.status != ChallengeStatus.PENDING
        or challenge.expires_at <= timezone.now()
    ):
        logger.warning("[AuthEventListener] Défi invalide ou expiré: %s", challenge_id)
        return

    phone = payload.get("phone") or challenge.phone
    telegram_user_id = str(payload.get("telegramUserId") or "")
    chat_id = str(payload.get("chatId") or "")

    # ─── CHANGEMENT DE NUMÉRO ────────────────────────────────────────────────
    if challenge.purpose == ChallengePurpose.CHANGE_PHONE and challenge.user_id:
        current_user = challenge.user
        old_phone = current_user.phone_e164 if current_user else None
        old_telegram_user_id = current_user.telegram_user_id if current_user else None
        try:
            with transaction.atomic():
                User.objects.filter(id=challenge.user_id).update(
                    phone_e164=phone,
                    telegram_user_id=telegram_user_id,
                    telegram_chat_id=chat_id,
                    telegram_blocked=False,
                )
                AuthChallenge.objects.filter(id=challenge.id).update(
                    status=ChallengeStatus.VERIFIED
                )
                log_audit(
                    user_id=str(challenge.user_id),
                    action="USER_PHONE_CHANGED",
                    metadata={
                        "oldPhone": old_phone,
                        "newPhone": phone,
                        "oldTelegramUserId": old_telegram_user_id,
                        "newTelegramUserId": telegram_user_id,
                        "chatId": chat_id,
                    },
                )
        except IntegrityError as exc:
            message = str(exc)
            is_telegram_conflict = (
                "telegram_user_id" in message or "telegramuserid" in message.lower()
            )
            fail_reason = (
                "TELEGRAM_ACCOUNT_ALREADY_LINKED"
                if is_telegram_conflict
                else "PHONE_ALREADY_IN_USE"
            )
            user_message = (
                "❌ *Action refusée :* Ce compte Telegram est déjà lié à un autre compte FORSA."
                if is_telegram_conflict
                else "❌ *Action refusée :* Ce numéro de téléphone est déjà associé à un autre compte FORSA."
            )
            AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.FAILED)
            log_audit(
                user_id=str(challenge.user_id),
                action="PHONE_CHANGE_FAILED",
                metadata={
                    "reason": fail_reason,
                    "attemptedPhone": phone,
                    "attemptedTelegramUserId": telegram_user_id,
                },
            )
            _send_telegram_message(chat_id, user_message)
            logger.warning(
                "[AuthEventListener] Conflit changement numéro (userId=%s, raison=%s)",
                challenge.user_id,
                fail_reason,
            )
            return

        logger.info(
            "[AuthEventListener] Numéro mis à jour pour userId=%s (%s -> %s)",
            challenge.user_id,
            mask_phone(old_phone),
            mask_phone(phone),
        )
        _send_telegram_message(
            chat_id,
            "✅ *Votre numéro a été mis à jour avec succès !*\n\n"
            f"Votre compte FORSA est désormais associé au numéro `{phone}`.",
        )
        return

    # ─── RÉCUPÉRATION DU NUMÉRO ──────────────────────────────────────────────
    if challenge.purpose == ChallengePurpose.RECOVER_PHONE and challenge.user_id:
        try:
            result = complete_phone_recovery(
                challenge.user_id, phone, telegram_user_id, chat_id
            )
            AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.VERIFIED)
            if result["isMerchantDelay"]:
                text = (
                    "🔒 *Demande de récupération enregistrée.*\n\n"
                    "Par mesure de sécurité pour votre boutique vérifiée, votre nouveau "
                    f"numéro sera activé dans {settings.RECOVERY_MERCHANT_DELAY_HOURS} heures."
                )
            else:
                text = (
                    "✅ *Votre numéro a été récupéré avec succès !*\n\n"
                    f"Votre compte FORSA est désormais associé au numéro `{phone}`."
                )
            _send_telegram_message(chat_id, text)
            return
        except Exception as exc:  # noqa: BLE001
            logger.exception("[AuthEventListener] Erreur récupération numéro: %s", exc)
            AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.FAILED)
            return

    # ─── CONNEXION / INSCRIPTION / CONFIRMATION ───────────────────────────────
    code = f"{secrets.randbelow(900000) + 100000:06d}"
    code_expires_at = timezone.now() + timedelta(minutes=5)
    cache_challenge_code(str(challenge.id), code)
    AuthChallenge.objects.filter(id=challenge.id).update(
        code_hash=hash_string(code), expires_at=code_expires_at
    )
    if phone:
        User.objects.filter(phone_e164=phone).update(
            telegram_user_id=telegram_user_id,
            telegram_chat_id=chat_id,
            telegram_blocked=False,
        )
    logger.info("[AuthEventListener] Code OTP émis pour %s", mask_phone(phone))
    bus.publish(
        "telegram.send.otp",
        {
            "chatId": chat_id,
            "code": code,
            "expiresAt": code_expires_at,
            "challengeId": str(challenge.id),
        },
    )


def handle_telegram_rejected(event: dict) -> None:
    close_old_connections()
    try:
        payload = _payload(event)
        challenge_id = payload.get("challengeId")
        if not challenge_id:
            return
        challenge = AuthChallenge.objects.filter(id=challenge_id).first()
        if challenge is None or challenge.status != ChallengeStatus.PENDING:
            return
        AuthChallenge.objects.filter(id=challenge.id).update(status=ChallengeStatus.FAILED)
        log_audit(
            user_id=str(challenge.user_id) if challenge.user_id else None,
            action="TELEGRAM_CONTACT_REJECTED",
            metadata={
                "challengeId": str(challenge.id),
                "purpose": challenge.purpose,
                "reason": payload.get("reason") or "PHONE_MISMATCH",
                "attemptedTelegramUserId": payload.get("telegramUserId"),
            },
        )
        logger.warning(
            "[AuthEventListener] Défi %s marqué FAILED (rejet Telegram: %s)",
            challenge.id,
            payload.get("reason") or "PHONE_MISMATCH",
        )
    finally:
        close_old_connections()


def _find_shop(payload: dict) -> Shop | None:
    shop_id = payload.get("shopId")
    merchant_id = payload.get("merchantId") or payload.get("userId")
    if shop_id:
        return Shop.objects.filter(id=shop_id).first()
    if merchant_id:
        return Shop.objects.filter(user_id=merchant_id).first()
    return None


def _changed_at(payload: dict) -> str:
    value = payload.get("suspendedAt") or payload.get("reactivatedAt") or payload.get("changedAt")
    if isinstance(value, str) and value:
        return value
    return timezone.now().isoformat().replace("+00:00", "Z")


def _find_account_user(payload: dict) -> User | None:
    user_id = payload.get("userId") or payload.get("merchantId") or payload.get("accountId")
    if not user_id:
        return None
    return User.objects.select_related("shop").filter(id=user_id).first()


def handle_merchant_event(event: dict) -> None:
    close_old_connections()
    try:
        event_type = event.get("type") or event.get("name")
        payload = _payload(event)
        if event_type == "merchant.suspended":
            shop = _find_shop(payload)
            if shop is None:
                return
            reason = payload.get("reason") or "Suspendu suite à des signalements répétés"
            Shop.objects.filter(id=shop.id).update(
                verification_status=ShopStatus.SUSPENDED, suspension_reason=reason
            )
            User.objects.filter(id=shop.user_id).update(status="SUSPENDED")
            _publish_silent(
                "shop.status_changed",
                {
                    "shopId": str(shop.id),
                    "merchantId": str(shop.user_id),
                    "userId": str(shop.user_id),
                    "status": "SUSPENDED",
                    "reason": reason,
                },
            )
        elif event_type == "merchant.approved":
            shop = _find_shop(payload)
            if shop is None:
                return
            Shop.objects.filter(id=shop.id).update(verification_status=ShopStatus.APPROVED)
            User.objects.filter(id=shop.user_id).update(status="ACTIVE")
            _publish_silent(
                "shop.status_changed",
                {
                    "shopId": str(shop.id),
                    "merchantId": str(shop.user_id),
                    "userId": str(shop.user_id),
                    "status": "ACTIVE",
                    "shopStatus": "APPROVED",
                },
            )
        elif event_type == "merchant.reactivated":
            shop = _find_shop(payload)
            if shop is None:
                return
            Shop.objects.filter(id=shop.id).update(
                verification_status=ShopStatus.APPROVED, suspension_reason=None
            )
            User.objects.filter(id=shop.user_id).update(status="ACTIVE")
            _publish_silent(
                "shop.status_changed",
                {
                    "shopId": str(shop.id),
                    "merchantId": str(shop.user_id),
                    "userId": str(shop.user_id),
                    "status": "ACTIVE",
                    "shopStatus": "APPROVED",
                },
            )
        elif event_type == "merchant.rejected":
            shop = _find_shop(payload)
            if shop is None:
                return
            reason = payload.get("reason") or "Dossier rejeté par la modération"
            Shop.objects.filter(id=shop.id).update(
                verification_status=ShopStatus.REJECTED,
                reject_reason=reason,
                suspension_reason=None,
            )
            _publish_silent(
                "shop.status_changed",
                {
                    "shopId": str(shop.id),
                    "status": "REJECTED",
                    "reason": payload.get("reason"),
                },
            )
        elif event_type in {"reservation.picked_up", "shop.rating_updated"}:
            logger.info("[MS1-RabbitMQ] Événement %s reçu pour boutique: %s", event_type, payload.get("shopId"))
    finally:
        close_old_connections()


def handle_account_event(event: dict) -> None:
    """Applique les décisions de modération de compte émises par MS4."""
    close_old_connections()
    try:
        event_type = event.get("type") or event.get("name")
        payload = _payload(event)
        user = _find_account_user(payload)
        if user is None:
            logger.warning("[MS1-RabbitMQ] Compte introuvable pour %s: %s", event_type, payload)
            return

        shop = getattr(user, "shop", None)
        changed_at = _changed_at(payload)

        if event_type in ACCOUNT_SUSPENDED_EVENTS:
            reason = payload.get("reason") or "Compte suspendu par la modération"
            User.objects.filter(id=user.id).update(status="SUSPENDED")
            if shop is not None:
                Shop.objects.filter(id=shop.id).update(
                    verification_status=ShopStatus.SUSPENDED,
                    suspension_reason=reason,
                )
                _publish_silent(
                    "shop.status_changed",
                    {
                        "shopId": str(shop.id),
                        "merchantId": str(user.id),
                        "userId": str(user.id),
                        "status": "SUSPENDED",
                        "shopStatus": "SUSPENDED",
                        "reason": reason,
                    },
                )
            _publish_silent(
                "account.status.changed",
                {
                    "userId": str(user.id),
                    "status": "SUSPENDED",
                    "reason": reason,
                    "changedAt": changed_at,
                },
            )
            logger.info("[MS1-RabbitMQ] Compte %s suspendu (%s)", user.id, reason)
        elif event_type in ACCOUNT_REACTIVATED_EVENTS:
            User.objects.filter(id=user.id).update(status="ACTIVE")
            if shop is not None and shop.verification_status == ShopStatus.SUSPENDED:
                Shop.objects.filter(id=shop.id).update(
                    verification_status=ShopStatus.APPROVED, suspension_reason=None
                )
                _publish_silent(
                    "shop.status_changed",
                    {
                        "shopId": str(shop.id),
                        "merchantId": str(user.id),
                        "userId": str(user.id),
                        "status": "ACTIVE",
                        "shopStatus": "APPROVED",
                    },
                )
            _publish_silent(
                "account.status.changed",
                {
                    "userId": str(user.id),
                    "status": "ACTIVE",
                    "changedAt": changed_at,
                },
            )
            logger.info("[MS1-RabbitMQ] Compte %s réactivé", user.id)
    finally:
        close_old_connections()


def register_memory_handlers() -> None:
    bus.subscribe_memory(["telegram.contact.received"], handle_telegram_contact)
    bus.subscribe_memory(["telegram.contact.rejected"], handle_telegram_rejected)
    bus.subscribe_memory(
        [
            "merchant.suspended",
            "merchant.approved",
            "merchant.reactivated",
            "merchant.rejected",
            "reservation.picked_up",
            "shop.rating_updated",
        ],
        handle_merchant_event,
    )
    bus.subscribe_memory(
        ACCOUNT_EVENT_TYPES,
        handle_account_event,
    )


def run_contact_received() -> None:
    consume_queue(QUEUE_CONTACT_RECEIVED, ["telegram.contact.received"], handle_telegram_contact)


def run_contact_rejected() -> None:
    consume_queue(QUEUE_CONTACT_REJECTED, ["telegram.contact.rejected"], handle_telegram_rejected)


def run_merchant_events() -> None:
    consume_queue(
        QUEUE_MERCHANT_EVENTS,
        [
            "merchant.suspended",
            "merchant.approved",
            "merchant.reactivated",
            "merchant.rejected",
            "reservation.picked_up",
            "shop.rating_updated",
        ],
        handle_merchant_event,
    )


def run_account_events() -> None:
    consume_queue(
        QUEUE_ACCOUNT_EVENTS,
        list(ACCOUNT_EVENT_TYPES),
        handle_account_event,
    )


def run() -> None:
    """Lance tous les consommateurs RabbitMQ de MS1 dans des threads dédiés."""
    threads = [
        threading.Thread(target=run_contact_received, name="ms1-consumer-contact-received", daemon=True),
        threading.Thread(target=run_contact_rejected, name="ms1-consumer-contact-rejected", daemon=True),
        threading.Thread(target=run_merchant_events, name="ms1-consumer-merchant-events", daemon=True),
        threading.Thread(target=run_account_events, name="ms1-consumer-account-events", daemon=True),
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
