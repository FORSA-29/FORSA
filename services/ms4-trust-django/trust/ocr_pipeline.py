"""Shared OCR verification pipeline & MS2 decision synchronization for MS4."""

from __future__ import annotations

import json
import logging
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from typing import Any
from urllib.parse import quote

from django.conf import settings
from django.db import IntegrityError, transaction

from common.values import iso_z
from trust.events import publish_trust_event
from trust.models import DateCheck, ProcessedEvent
from trust.ocr import normalize_typed_date, verify_offer_date_image

logger = logging.getLogger(__name__)


def _non_empty_string(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    trimmed = value.strip()
    return trimmed or None


def run_idempotent_in_transaction(
    event_id: str | None,
    event_type: str,
    work,
) -> bool:
    """Run side-effects + ProcessedEvent insert in one transaction."""
    try:
        with transaction.atomic():
            if event_id:
                ProcessedEvent.objects.create(event_id=event_id, event_type=event_type)
            work()
        return True
    except IntegrityError:
        if event_id and ProcessedEvent.objects.filter(event_id=event_id).exists():
            logger.info("[MS4-Consumer] Événement dupliqué ignoré (%s): %s", event_type, event_id)
            return False
        raise


def notify_ms2_shop_status(
    shop_id: str,
    *,
    status: str,
    merchant_id: str = "",
    shop_name: str = "",
    address: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
    timeout_seconds: float = 4.0,
) -> bool:
    """Synchronize shop moderation status directly with MS2 over internal HTTP."""
    if "test" in sys.argv:
        return False
    ms2_base = str(getattr(settings, "MS2_BASE_URL", "") or "").strip().rstrip("/")
    internal_key = str(getattr(settings, "INTERNAL_API_KEY", "") or "").strip()
    if not ms2_base or not internal_key:
        return False

    url = f"{ms2_base}/internal/shops/{quote(shop_id, safe='')}/status"
    body = json.dumps(
        {
            "status": status,
            "merchantId": merchant_id,
            "shopName": shop_name,
            "address": address or "",
            "latitude": latitude or 0.0,
            "longitude": longitude or 0.0,
        },
        default=str,
    ).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Internal-API-Key": internal_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
            return 200 <= getattr(resp, "status", 200) < 300
    except Exception as exc:  # noqa: BLE001 - RabbitMQ remains the async fallback
        logger.warning("[MS4-Admin] Synchro HTTP boutique vers MS2 impossible pour %s: %s", shop_id, exc)
        return False


def notify_ms2_offer_decision(
    offer_id: str,
    event_type: str,
    payload: dict[str, Any],
    *,
    timeout_seconds: float = 5.0,
) -> bool:
    """Synchronize an offer verification decision directly with MS2 over internal HTTP."""
    if "test" in sys.argv:
        return False
    ms2_base = str(getattr(settings, "MS2_BASE_URL", "") or "").strip().rstrip("/")
    internal_key = str(getattr(settings, "INTERNAL_API_KEY", "") or "").strip()
    if not ms2_base or not internal_key:
        return False

    url = f"{ms2_base}/internal/offers/{quote(offer_id, safe='')}/verification-decision"
    body = json.dumps({"type": event_type, "payload": payload}, default=str).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "X-Internal-API-Key": internal_key,
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout_seconds) as resp:
            return 200 <= getattr(resp, "status", 200) < 300
    except Exception as exc:  # noqa: BLE001 - RabbitMQ remains the async fallback
        logger.warning("[MS4-OCR] Synchro HTTP vers MS2 impossible pour %s: %s", offer_id, exc)
        return False


def process_offer_verification(
    payload: dict[str, Any],
    *,
    event_id: str | None = None,
    event_type: str = "offer.needs_verification",
    image_bytes: bytes | None = None,
    timeout_seconds: float | None = None,
    publish_events: bool = True,
    publish_fn=None,
    sync_ms2: bool = True,
) -> dict[str, Any] | None:
    """Run OCR verification (<= 5s) and store DateCheck for offer_needs_verification."""
    offer_id = _non_empty_string(payload.get("offerId"))
    if not offer_id:
        return None

    if event_id and ProcessedEvent.objects.filter(event_id=event_id).exists():
        logger.info("[MS4-Consumer] Événement dupliqué ignoré (%s): %s", event_type, event_id)
        return None

    shop_id = (
        _non_empty_string(payload.get("shopId"))
        or _non_empty_string(payload.get("merchantId"))
        or "unknown-shop"
    )
    verification_event_id = _non_empty_string(payload.get("verificationEventId"))
    raw_typed_date = payload.get("typedExpiryDate") or payload.get("productExpiryDate") or ""
    typed_date = normalize_typed_date(str(raw_typed_date))
    photo_url = payload.get("photoUrl")
    if photo_url is None:
        photo_url = payload.get("datePhotoUrl") or ""
    product_type = _non_empty_string(payload.get("productType"))

    # Fresh products have no printed expiry stamp on packaging: auto-approve when no photo is sent.
    if product_type == "FRESH" and not photo_url and not image_bytes:
        outcome = {
            "result": "MATCH",
            "status": "AUTO_DECIDED",
            "extractedDate": typed_date,
            "typedDate": typed_date,
            "confidence": 1.0,
            "rawOcrText": "",
            "timedOut": False,
        }
    else:
        outcome = verify_offer_date_image(
            photo_url=photo_url or None,
            typed_date=typed_date,
            image_bytes=image_bytes,
            timeout_seconds=timeout_seconds,
        )

    holder: dict[str, DateCheck | None] = {"check": None}

    def work() -> None:
        now = datetime.now(timezone.utc)
        values = {
            "shop_id": shop_id,
            "verification_event_id": verification_event_id,
            "title": payload.get("title") or payload.get("name"),
            "typed_date": typed_date,
            "photo_url": photo_url or "",
            "extracted_date": outcome["extractedDate"],
            "raw_ocr_text": outcome["rawOcrText"],
            "confidence": outcome["confidence"],
            "result": outcome["result"],
            "status": outcome["status"],
            "decision_note": outcome.get("rejectionReason"),
            "decided_by": None,
            "decided_at": now if outcome["status"] == "AUTO_DECIDED" else None,
        }

        existing = DateCheck.objects.filter(offer_id=offer_id).first()
        if existing is None:
            holder["check"] = DateCheck.objects.create(offer_id=offer_id, **values)
            return
        for field_name, value in values.items():
            setattr(existing, field_name, value)
        existing.save(update_fields=[*values.keys(), "updated_at"])
        holder["check"] = existing

    processed = run_idempotent_in_transaction(event_id, event_type, work)
    if not processed:
        return None

    event_body = {
        "offerId": offer_id,
        "shopId": shop_id,
        "verificationEventId": verification_event_id,
        "result": outcome["result"],
        "confidence": outcome["confidence"],
        "extractedDate": outcome["extractedDate"],
        "typedDate": outcome["typedDate"],
    }

    if outcome["result"] == "MATCH":
        decision_event_type = "offer.date_verified"
        decision_payload = {
            **event_body,
            "verified": True,
            "verifiedDate": outcome["extractedDate"] or outcome["typedDate"],
        }
    elif outcome["result"] == "UNCERTAIN":
        decision_event_type = "offer.manual_review"
        reason = (
            "Délai OCR de 5s dépassé — validation manuelle requise."
            if outcome.get("timedOut")
            else "Lecture OCR incertaine — validation manuelle requise."
        )
        decision_payload = {**event_body, "reason": reason}
    else:
        decision_event_type = "offer.date_verified.rejected"
        decision_payload = {
            **event_body,
            "verified": False,
            "rejectionReason": outcome.get("rejectionReason"),
        }

    if publish_events:
        emit = publish_fn or publish_trust_event
        emit(decision_event_type, decision_payload)

    if sync_ms2 and verification_event_id:
        notify_ms2_offer_decision(offer_id, decision_event_type, decision_payload)

    check = holder["check"]
    return {
        "dateCheckId": check.id if check else None,
        "eventType": decision_event_type,
        "payload": decision_payload,
        "status": outcome["status"],
        "result": outcome["result"],
        "timedOut": bool(outcome.get("timedOut")),
        "createdAt": iso_z(check.created_at) if check else None,
    }
