"""Bot Telegram officiel FORSA : long polling singleton, envoi OTP et rejet de contact."""
from __future__ import annotations

import hashlib
import logging
import os
import re
import threading
import time
from datetime import datetime

import requests
from django.conf import settings

from ops.events import bus, consume_queue
from ops.masking import mask_phone

logger = logging.getLogger(__name__)

API_BASE = "https://api.telegram.org/bot{token}"

pending_challenges: dict[str, dict] = {}
chat_to_challenge: dict[int, dict] = {}
_lock = threading.RLock()
_is_polling = False
_offset = 0
_stop_event = threading.Event()
_purge_started = False

MAX_PENDING_CHALLENGES = settings.MAX_PENDING_CHALLENGES


def hash_string(value: str) -> str:
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def normalize_to_e164(raw: str | None) -> str | None:
    if not raw:
        return None
    clean = re.sub(r"[\s.\-()]", "", raw)
    if clean.startswith("00213"):
        clean = "+213" + clean[5:]
    elif clean.startswith("213") and len(clean) == 12:
        clean = "+" + clean
    elif re.fullmatch(r"0[567]\d{8}", clean):
        clean = "+213" + clean[1:]
    elif re.fullmatch(r"[567]\d{8}", clean):
        clean = "+213" + clean
    return clean if re.fullmatch(r"\+213[567]\d{8}", clean) else None


def _expires_epoch(value) -> float | None:
    if not value:
        return None
    if isinstance(value, (int, float)):
        return float(value) / 1000 if value > 10_000_000_000 else float(value)
    try:
        return datetime.fromisoformat(str(value).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return None


def purge_expired_challenges() -> int:
    now = time.time()
    count = 0
    with _lock:
        for key, challenge in list(pending_challenges.items()):
            expires = _expires_epoch(challenge.get("expiresAt"))
            if expires is not None and expires <= now:
                pending_challenges.pop(key, None)
                count += 1
    return count


def register_pending_challenge(nonce_hash: str, challenge: dict) -> None:
    with _lock:
        if len(pending_challenges) >= MAX_PENDING_CHALLENGES:
            now = time.time()
            for key, item in list(pending_challenges.items()):
                expires = _expires_epoch(item.get("expiresAt"))
                if expires is not None and expires <= now:
                    pending_challenges.pop(key, None)
            if len(pending_challenges) >= MAX_PENDING_CHALLENGES:
                first_key = next(iter(pending_challenges), None)
                if first_key:
                    pending_challenges.pop(first_key, None)
        pending_challenges[nonce_hash] = challenge


def _cleanup_loop() -> None:
    while not _stop_event.wait(60):
        try:
            purge_expired_challenges()
        except Exception:  # noqa: BLE001
            logger.exception("[TelegramBot] Erreur purge des défis")


def delete_webhook(token: str) -> bool:
    try:
        response = requests.post(f"{API_BASE.format(token=token)}/deleteWebhook", timeout=10)
        data = response.json()
        if data.get("ok"):
            logger.info("[TelegramBot] Webhook Telegram supprimé (Long Polling activé).")
            return True
        return False
    except Exception as exc:  # noqa: BLE001
        logger.warning("[TelegramBot] Impossible de supprimer le webhook: %s", exc)
        return False


def send_telegram_otp_code(chat_id, code: str) -> bool:
    token = settings.TELEGRAM_BOT_TOKEN
    if not token:
        return False
    html_text = (
        "🔐 <b>FORSA — Code de vérification</b>\n\n"
        f"<pre><code>{code}</code></pre>\n"
        "📋 <b>Copiez ce code et saisissez-le sur FORSA pour valider votre action.</b>\n\n"
        "⏱️ <i>Valable 5 minutes. Ne partagez jamais ce code.</i>"
    )
    payload = {
        "chat_id": chat_id,
        "text": html_text,
        "parse_mode": "HTML",
        "reply_markup": {
            "inline_keyboard": [[{"text": "📋 Copier le code", "copy_text": {"text": code}}]]
        },
    }
    try:
        response = requests.post(
            f"{API_BASE.format(token=token)}/sendMessage", json=payload, timeout=10
        )
        data = response.json()
        if (
            response.status_code == 403
            or data.get("error_code") == 403
            or "bot was blocked by the user" in (data.get("description") or "")
        ):
            logger.warning("[TelegramBot] Utilisateur (chatId: %s) a bloqué le bot (403).", chat_id)
            return False
        return bool(data.get("ok"))
    except Exception as exc:  # noqa: BLE001
        logger.error("[TelegramBot] Erreur sendTelegramOtpCode: %s", exc)
        return False


def send_telegram_message(chat_id, text: str, reply_markup: dict | None = None) -> bool:
    token = settings.TELEGRAM_BOT_TOKEN
    if not token:
        return False
    payload: dict = {"chat_id": chat_id, "text": text, "parse_mode": "Markdown"}
    if reply_markup:
        payload["reply_markup"] = reply_markup
    try:
        response = requests.post(
            f"{API_BASE.format(token=token)}/sendMessage", json=payload, timeout=10
        )
        data = response.json()
        if (
            response.status_code == 403
            or data.get("error_code") == 403
            or "bot was blocked by the user" in (data.get("description") or "")
        ):
            logger.warning("[TelegramBot] Utilisateur (chatId: %s) a bloqué le bot (403).", chat_id)
            return False
        return bool(data.get("ok"))
    except Exception as exc:  # noqa: BLE001
        logger.error("[TelegramBot] Erreur sendTelegramMessage: %s", exc)
        return False


def _publish_rejection(challenge_id: str, reason: str, sender_id, chat_id) -> None:
    try:
        bus.publish(
            "telegram.contact.rejected",
            {
                "challengeId": challenge_id,
                "reason": reason,
                "telegramUserId": str(sender_id) if sender_id else None,
                "chatId": str(chat_id),
            },
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("[EventBus] Erreur publish telegram.contact.rejected: %s", exc)


def handle_telegram_update(update: dict) -> None:
    message = update.get("message") or {}
    chat = message.get("chat") or {}
    if not chat:
        return
    chat_id = chat.get("id")
    sender_id = (message.get("from") or {}).get("id")

    text = message.get("text")
    if text and text.startswith("/start"):
        parts = text.strip().split()
        nonce = parts[1].strip() if len(parts) > 1 else None
        if not nonce:
            send_telegram_message(
                chat_id,
                "👋 *Bienvenue sur le Bot Officiel FORSA !*\n\n"
                "Lancez votre connexion ou votre action sur FORSA pour vous "
                "authentifier en toute sécurité. 🚀",
                {"remove_keyboard": True},
            )
            return

        nonce_hash = hash_string(nonce)
        with _lock:
            challenge = pending_challenges.get(nonce_hash)
        if not challenge:
            send_telegram_message(
                chat_id,
                "⚠️ *Lien de connexion expiré ou invalide.*\n\n"
                "Veuillez relancer la demande depuis FORSA.",
                {"remove_keyboard": True},
            )
            return

        expires = _expires_epoch(challenge.get("expiresAt"))
        if expires is not None and time.time() > expires:
            with _lock:
                pending_challenges.pop(nonce_hash, None)
            send_telegram_message(
                chat_id,
                "⚠️ *Lien de connexion expiré.*\n\n"
                "Ce lien a dépassé sa durée de validité (10 minutes). "
                "Veuillez relancer votre demande depuis FORSA.",
                {"remove_keyboard": True},
            )
            return

        with _lock:
            chat_to_challenge[chat_id] = {
                "challengeId": challenge["challengeId"],
                "phone": challenge["phone"],
            }

        send_telegram_message(
            chat_id,
            "👋 Bonjour !\n\n"
            "🛡️ *Connexion sécurisée FORSA*\n"
            f"Numéro demandé : `{challenge['phone']}`\n\n"
            "👇 *Appuyez sur le bouton ci-dessous pour confirmer votre numéro :*",
            {
                "keyboard": [[{"text": "📱 Partager mon contact", "request_contact": True}]],
                "resize_keyboard": true_if_needed(),
                "one_time_keyboard": True,
            },
        )
        return

    contact = message.get("contact")
    if not contact:
        return

    contact_phone = normalize_to_e164(contact.get("phone_number"))
    contact_user_id = contact.get("user_id")
    with _lock:
        session = chat_to_challenge.get(chat_id)

    if not session:
        send_telegram_message(
            chat_id,
            "⚠️ *Session expirée ou introuvable.*\n\nVeuillez relancer votre demande sur FORSA.",
            {"remove_keyboard": True},
        )
        return

    if not contact_phone:
        send_telegram_message(
            chat_id,
            "❌ Numéro de téléphone invalide. Utilisez un numéro mobile algérien.",
            {"remove_keyboard": True},
        )
        _publish_rejection(session["challengeId"], "INVALID_PHONE_FORMAT", sender_id, chat_id)
        with _lock:
            chat_to_challenge.pop(chat_id, None)
        return

    if contact_user_id and sender_id and contact_user_id != sender_id:
        send_telegram_message(
            chat_id,
            "❌ *Attention — Sécurité :* Le contact partagé ne correspond pas à votre propre compte Telegram. Défi annulé.",
            {"remove_keyboard": True},
        )
        _publish_rejection(session["challengeId"], "TELEGRAM_USER_MISMATCH", sender_id, chat_id)
        with _lock:
            chat_to_challenge.pop(chat_id, None)
        return

    expected_phone = session["phone"]
    if expected_phone != contact_phone:
        if settings.DEBUG:
            logger.warning(
                "[TelegramSecurity] Mismatch : Contact (%s) != Attendu (%s)",
                mask_phone(contact_phone),
                mask_phone(expected_phone),
            )
        send_telegram_message(
            chat_id,
            "❌ *Numéro non concordant*\n\n"
            "Le contact partagé ne correspond pas au numéro de la demande.\n\n"
            "Défi annulé. Veuillez utiliser le compte Telegram correspondant à votre numéro.",
            {"remove_keyboard": True},
        )
        _publish_rejection(session["challengeId"], "PHONE_MISMATCH", sender_id, chat_id)
        with _lock:
            chat_to_challenge.pop(chat_id, None)
        return

    try:
        bus.publish(
            "telegram.contact.received",
            {
                "challengeId": session["challengeId"],
                "phone": contact_phone,
                "telegramUserId": str(sender_id),
                "chatId": str(chat_id),
            },
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("[EventBus] Erreur publish telegram.contact.received: %s", exc)

    with _lock:
        chat_to_challenge.pop(chat_id, None)


def true_if_needed() -> bool:
    return True


def handle_challenge_created(event: dict) -> None:
    payload = event.get("payload") or event.get("data") or {}
    key = payload.get("nonceHash") or (
        hash_string(payload["nonce"]) if payload.get("nonce") else None
    )
    if key and payload.get("challengeId") and payload.get("phone"):
        register_pending_challenge(
            key,
            {
                "challengeId": payload["challengeId"],
                "phone": payload["phone"],
                "expiresAt": payload.get("expiresAt"),
            },
        )


def handle_send_otp(event: dict) -> None:
    occurred = _expires_epoch(event.get("occurredAt"))
    if occurred is not None and time.time() > occurred + settings.OTP_TTL_SECONDS:
        logger.warning(
            "[TelegramBot] OTP expiré (> %ss). Message abandonné.",
            settings.OTP_TTL_SECONDS,
        )
        return
    payload = event.get("payload") or event.get("data") or {}
    if payload.get("chatId") and payload.get("code"):
        send_telegram_otp_code(payload["chatId"], str(payload["code"]))


def handle_send_message(event: dict) -> None:
    payload = event.get("payload") or event.get("data") or {}
    if payload.get("chatId") and payload.get("text"):
        send_telegram_message(payload["chatId"], payload["text"], {"remove_keyboard": True})


def run_challenge_consumer() -> None:
    consume_queue(
        "q.ms5-notifications.telegram.challenge.created",
        ["telegram.challenge.created"],
        handle_challenge_created,
    )


def run_otp_consumer() -> None:
    consume_queue(
        "q.ms5-notifications.telegram.send.otp",
        ["telegram.send.otp"],
        handle_send_otp,
    )


def run_message_consumer() -> None:
    consume_queue(
        "q.ms5-notifications.telegram.send.message",
        ["telegram.send.message"],
        handle_send_message,
    )


def poll_updates_once() -> bool:
    global _is_polling, _offset
    token = settings.TELEGRAM_BOT_TOKEN
    if not token:
        return False

    url = f"{API_BASE.format(token=token)}/getUpdates?offset={_offset}&timeout=20"
    response = requests.get(url, timeout=25)
    if not response.ok:
        if response.status_code == 409:
            # Une autre instance poll déjà ce bot (ex. autre PC de test avec le
            # même token) : on arrête seulement le polling ici. Surtout pas de
            # os._exit : l'API notifications et les consommateurs doivent continuer.
            logger.error(
                "[TelegramBot] ERREUR 409 CONFLICT: Une autre instance du bot tourne déjà. "
                "Polling Telegram désactivé sur cette instance (API notifications maintenue)."
            )
            _is_polling = False
            return False
        if response.status_code in {401, 404}:
            logger.error("[TelegramBot] Token bot invalide (HTTP %s).", response.status_code)
            _is_polling = False
            return False
        time.sleep(3)
        return True

    data = response.json()
    if data.get("ok") and isinstance(data.get("result"), list):
        for update in data["result"]:
            _offset = update["update_id"] + 1
            handle_telegram_update(update)
    return True


def _poll_loop() -> None:
    while _is_polling:
        try:
            if not poll_updates_once():
                break
        except Exception as exc:  # noqa: BLE001
            logger.debug("[TelegramBot] Polling retry: %s", exc)
            time.sleep(4)


def start_telegram_bot() -> None:
    global _is_polling, _purge_started
    token = settings.TELEGRAM_BOT_TOKEN
    if not token:
        if not settings.DEBUG:
            raise RuntimeError(
                "FATAL: TELEGRAM_BOT_TOKEN manquant pour démarrer le bot Telegram en production."
            )
        logger.warning("[TelegramBot] TELEGRAM_BOT_TOKEN non configuré. Bot inactif en dev.")
        return
    if _is_polling:
        return

    _is_polling = True
    _stop_event.clear()
    delete_webhook(token)

    if not _purge_started:
        _purge_started = True
        threading.Thread(target=_cleanup_loop, name="telegram-purge", daemon=True).start()

    logger.info("[TelegramBot] Bot Telegram actif en mode Long Polling (Singleton MS5)...")
    threading.Thread(target=_poll_loop, name="telegram-poll", daemon=True).start()


def stop_telegram_bot() -> None:
    global _is_polling
    _is_polling = False
    _stop_event.set()
    logger.info("[TelegramBot] Bot Telegram arrêté.")
