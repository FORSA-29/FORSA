"""Dérivation déterministe des clés d'idempotence d'événements."""
from __future__ import annotations

import hashlib
import json
from typing import Any


def _normalize(value: Any) -> Any:
    if isinstance(value, list):
        return [_normalize(item) for item in value]
    if isinstance(value, dict):
        return {key: _normalize(value[key]) for key in sorted(value.keys())}
    return value


def stable_stringify(value: Any) -> str:
    return json.dumps(_normalize(value), separators=(",", ":"), ensure_ascii=False)


def resolve_event_key(event: dict) -> str:
    event_id = event.get("eventId")
    if event_id:
        return str(event_id)

    event_type = event.get("type") or event.get("name") or "unknown"
    payload = event.get("payload")
    if payload is None:
        payload = event.get("data")
    if payload is None:
        payload = {}

    digest = hashlib.sha256(
        f"{event_type}:{stable_stringify(payload)}".encode("utf-8")
    ).hexdigest()
    return f"derived:{digest}"


BUSINESS_EVENT_KEYS: dict[str, tuple[str, str]] = {
    "merchant.approved": ("decidedAt", "shopId"),
    "merchant.rejected": ("decidedAt", "shopId"),
    "merchant.suspended": ("suspendedAt", "shopId"),
    "merchant.reactivated": ("reactivatedAt", "shopId"),
    "user.suspended": ("suspendedAt", "userId"),
    "user.reactivated": ("reactivatedAt", "userId"),
    "review.created": ("createdAt", "reviewId"),
}


def resolve_business_event_key(event: dict) -> str:
    event_type = event.get("type") or event.get("name") or ""
    payload = event.get("payload")
    if payload is None:
        payload = event.get("data")

    cfg = BUSINESS_EVENT_KEYS.get(event_type)
    if cfg and isinstance(payload, dict):
        timestamp_field, id_field = cfg
        entity_id = payload.get(id_field)
        decision_at = payload.get(timestamp_field) or event.get("occurredAt")
        if (
            isinstance(entity_id, str)
            and len(entity_id) > 0
            and isinstance(decision_at, str)
            and len(decision_at) > 0
        ):
            return f"business:{event_type}:{entity_id}:{decision_at}"

    return resolve_event_key(event)
