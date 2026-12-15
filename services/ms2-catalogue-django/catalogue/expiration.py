"""Offer expiration processor (port of ``src/jobs/expirationJob.ts``)."""

from __future__ import annotations

import logging
from datetime import datetime

from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from catalogue.models import Offer, OfferStatus
from common.algiers import algiers_end_of_day
from common.events import build_event, publish_event

logger = logging.getLogger(__name__)


def is_offer_expired(offer: Offer, now: datetime) -> bool:
    """Return True when ``offer`` has passed its pickup or product expiry."""
    if offer.expires_at <= now:
        return True
    if offer.product_expiry_date <= now:
        return True
    if offer.same_day_expiry and algiers_end_of_day(offer.product_expiry_date) <= now:
        return True
    return False


def check_and_expire_offers(now: datetime | None = None) -> list[dict[str, str]]:
    """Atomically expire due offers and emit ``offer.expired`` after commit.

    Uses ``select_for_update(skip_locked=True)`` so overlapping workers never
    transition the same offer or emit duplicate ``offer.expired`` events.
    Returns a list of ``{"offerId": ..., "merchantId": ..., "shopId": ...}``
    dicts expired in this run.  MS3 consumes ``offer.expired`` to cancel
    pending reservations; ``shopId`` is included for log correlation and MS4
    consistency (confirmed with the MS3 team).
    """
    current_time = now or timezone.now()
    expired_items: list[dict[str, str]] = []

    with transaction.atomic():
        candidates = list(
            Offer.objects.select_for_update(skip_locked=True)
            .filter(
                Q(status__in=[OfferStatus.ACTIVE, OfferStatus.PENDING_VERIFICATION]),
                Q(expires_at__lte=current_time) | Q(product_expiry_date__lte=current_time),
            )
            .only(
                "id",
                "merchant_id",
                "shop_id",
                "status",
                "expires_at",
                "product_expiry_date",
                "same_day_expiry",
            )
        )

        to_expire = [offer for offer in candidates if is_offer_expired(offer, current_time)]
        if to_expire:
            expired_ids = [offer.id for offer in to_expire]
            Offer.objects.filter(
                pk__in=expired_ids,
                status__in=[OfferStatus.ACTIVE, OfferStatus.PENDING_VERIFICATION],
            ).update(
                status=OfferStatus.EXPIRED,
                expired_at=current_time,
                verification_event_id=None,
                updated_at=current_time,
            )
            expired_items = [
                {
                    "offerId": offer.id,
                    "merchantId": offer.merchant_id,
                    "shopId": offer.shop_id,
                }
                for offer in to_expire
            ]

    for payload in expired_items:
        publish_event(build_event("offer.expired", payload))

    if expired_items:
        logger.info("Expired %s offer(s).", len(expired_items))
    return expired_items
