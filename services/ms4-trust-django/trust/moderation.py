"""Merchant suspension service — Node ``moderation.service.ts`` parity.

``suspend_merchant_in_tx`` must be called inside an existing
``transaction.atomic()`` block; it records VerificationRequest.suspendedAt +
Sanction + ModerationLog atomically and returns the ``merchant.suspended``
payload for the caller to publish ONLY after the transaction commits.
It never fabricates an owner row (raises NotFoundError if unknown).
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from django.db import transaction
from django.utils import timezone

from common.errors import ApiError
from common.values import iso_z
from trust.events import publish_trust_event
from trust.models import (
    ModerationLog,
    Sanction,
    SanctionType,
    VerificationRequest,
    VerificationStatus,
)

logger = logging.getLogger(__name__)


@dataclass
class SuspendMerchantResult:
    already_suspended: bool
    shop_id: str
    user_id: str
    suspended_at: str
    event_payload: dict[str, Any] | None

    def to_dict(self) -> dict:
        return {
            "alreadySuspended": self.already_suspended,
            "shopId": self.shop_id,
            "userId": self.user_id,
            "suspendedAt": self.suspended_at,
        }


def suspend_merchant_in_tx(
    *,
    shop_id: str,
    reason: str,
    actor_id: str,
    actor_role: str,
    automatic: bool,
    total_reports: int | None = None,
) -> SuspendMerchantResult:
    existing = VerificationRequest.objects.filter(shop_id=shop_id).first()

    if existing is None:
        logger.error(
            "[MS4-Moderation] Suspension abandonnée pour shopId=%s : propriétaire inconnu "
            "(aucun dossier VerificationRequest).",
            shop_id,
        )
        raise ApiError(
            f"Impossible de suspendre la boutique {shop_id} : propriétaire inconnu.",
            code="NOT_FOUND",
            status=404,
        )

    if existing.suspended_at is not None or existing.status == VerificationStatus.SUSPENDED:
        return SuspendMerchantResult(
            already_suspended=True,
            shop_id=shop_id,
            user_id=existing.user_id,
            suspended_at=iso_z(existing.suspended_at or existing.decided_at or timezone.now()) or "",
            event_payload=None,
        )

    now = timezone.now()
    existing.suspended_at = now
    existing.suspension_reason = reason
    existing.decided_by = actor_id
    existing.decided_at = now
    existing.save(update_fields=["suspended_at", "suspension_reason", "decided_by", "decided_at", "updated_at"])

    Sanction.objects.create(
        target_type="SHOP",
        target_id=shop_id,
        user_id=existing.user_id,
        type=SanctionType.MERCHANT_SUSPENSION,
        reason=reason,
        automatic=automatic,
        report_count=total_reports,
        issued_by=actor_id,
        active=True,
    )

    ModerationLog.objects.create(
        actor_id=actor_id,
        actor_role=actor_role,
        action="MERCHANT_SUSPENDED",
        target_type="SHOP",
        target_id=shop_id,
        reason=reason,
        metadata={"automatic": automatic, "totalReports": total_reports},
    )

    event_payload = {
        "shopId": shop_id,
        "shopName": existing.shop_name,
        "userId": existing.user_id,
        "merchantId": existing.user_id,
        "reason": reason,
        "totalReports": total_reports or 0,
        "suspendedAt": iso_z(now),
    }

    return SuspendMerchantResult(
        already_suspended=False,
        shop_id=shop_id,
        user_id=existing.user_id,
        suspended_at=iso_z(now) or "",
        event_payload=event_payload,
    )


def suspend_merchant(**kwargs) -> SuspendMerchantResult:
    """Suspend in one DB transaction and emit ``merchant.suspended`` after commit."""
    with transaction.atomic():
        result = suspend_merchant_in_tx(**kwargs)

    if result.event_payload:
        publish_trust_event("merchant.suspended", result.event_payload)

    return result
