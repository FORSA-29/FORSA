"""MS3 integration events: offer.hidden / offer.rejected / offer.expired payloads.

The MS3 team confirmed that it cancels reservations on:
* ``offer.hidden`` and ``offer.rejected`` (PENDING + ACCEPTED reservations),
* ``offer.expired`` (PENDING reservations only).

Every event carries ``offerId``, ``merchantId`` and ``shopId`` so MS3/MS4 can
correlate without an extra lookup.
"""

from __future__ import annotations

import json
import uuid
from unittest.mock import patch

from django.test import TestCase

from catalogue.models import OfferStatus, ProductType
from messaging.consumers import dispatch_queue_message
from shops.models import ShopStatus
from tests.api_helpers import (
    DEFAULT_MERCHANT_ID,
    future,
    make_category,
    make_offer,
    make_shop,
    past,
)


def _envelope(event_type: str, payload: dict) -> bytes:
    return json.dumps(
        {
            "eventId": str(uuid.uuid4()),
            "type": event_type,
            "occurredAt": "2026-12-08T09:00:00.000Z",
            "payload": payload,
        }
    ).encode("utf-8")


def _events(mock_publish, event_type: str) -> list[dict]:
    return [
        call.args[0]
        for call in mock_publish.call_args_list
        if call.args[0]["type"] == event_type
    ]


class OfferHiddenEventTests(TestCase):
    @patch("messaging.consumers.publish_event", return_value=True)
    def test_suspension_publishes_one_hidden_event_per_transitioned_offer(
        self, mock_publish
    ) -> None:
        shop = make_shop(status=ShopStatus.ACTIVE)
        category = make_category()
        active = make_offer(shop, category, status=OfferStatus.ACTIVE)
        pending = make_offer(
            shop,
            category,
            status=OfferStatus.PENDING_VERIFICATION,
            verification_event_id="v-1",
        )
        draft = make_offer(shop, category, status=OfferStatus.DRAFT)
        sold_out = make_offer(shop, category, status=OfferStatus.SOLD_OUT)

        dispatch_queue_message(
            "ms2.merchant.events",
            _envelope(
                "merchant.suspended", {"merchantId": DEFAULT_MERCHANT_ID}
            ),
        )

        hidden_events = _events(mock_publish, "offer.hidden")
        self.assertEqual(
            {event["payload"]["offerId"] for event in hidden_events},
            {active.id, pending.id},
        )
        for event in hidden_events:
            self.assertEqual(event["payload"]["merchantId"], DEFAULT_MERCHANT_ID)
            self.assertEqual(event["payload"]["shopId"], shop.id)
            self.assertEqual(set(event["payload"]), {"offerId", "merchantId", "shopId"})

        for offer in (active, pending):
            offer.refresh_from_db()
            self.assertEqual(offer.status, OfferStatus.HIDDEN)
        draft.refresh_from_db()
        sold_out.refresh_from_db()
        self.assertEqual(draft.status, OfferStatus.DRAFT)
        self.assertEqual(sold_out.status, OfferStatus.SOLD_OUT)

    @patch("messaging.consumers.publish_event", return_value=True)
    def test_redelivery_does_not_duplicate_hidden_events(self, mock_publish) -> None:
        shop = make_shop(status=ShopStatus.ACTIVE)
        category = make_category()
        make_offer(shop, category, status=OfferStatus.ACTIVE)
        message = _envelope(
            "merchant.suspended", {"merchantId": DEFAULT_MERCHANT_ID}
        )

        dispatch_queue_message("ms2.merchant.events", message)
        dispatch_queue_message("ms2.merchant.events", message)

        self.assertEqual(len(_events(mock_publish, "offer.hidden")), 1)


class OfferRejectedEventTests(TestCase):
    def setUp(self) -> None:
        self.shop = make_shop(status=ShopStatus.ACTIVE)
        self.category = make_category()

    def _pending_offer(self, **overrides):
        values = {
            "status": OfferStatus.PENDING_VERIFICATION,
            "verification_event_id": "verify-1",
        }
        values.update(overrides)
        return make_offer(self.shop, self.category, **values)

    @patch("messaging.consumers.publish_event", return_value=True)
    def test_date_verification_rejection_publishes_offer_rejected_once(
        self, mock_publish
    ) -> None:
        offer = self._pending_offer()
        message = _envelope(
            "offer.date_verified.rejected",
            {
                "offerId": offer.id,
                "verificationEventId": "verify-1",
                "rejectionReason": "Illegible expiry stamp",
            },
        )

        dispatch_queue_message("ms2.offer.verified", message)
        dispatch_queue_message("ms2.offer.verified", message)

        offer.refresh_from_db()
        self.assertEqual(offer.status, OfferStatus.REJECTED)
        rejected = _events(mock_publish, "offer.rejected")
        self.assertEqual(len(rejected), 1)
        self.assertEqual(
            rejected[0]["payload"],
            {
                "offerId": offer.id,
                "merchantId": offer.merchant_id,
                "shopId": self.shop.id,
            },
        )

    @patch("messaging.consumers.publish_event", return_value=True)
    def test_failed_verification_flag_publishes_offer_rejected(
        self, mock_publish
    ) -> None:
        offer = self._pending_offer()

        dispatch_queue_message(
            "ms2.offer.verified",
            _envelope(
                "offer.date_verified",
                {
                    "offerId": offer.id,
                    "verificationEventId": "verify-1",
                    "verified": False,
                    "rejectionReason": "Freshness inspection failed.",
                },
            ),
        )

        offer.refresh_from_db()
        self.assertEqual(offer.status, OfferStatus.REJECTED)
        rejected = _events(mock_publish, "offer.rejected")
        self.assertEqual(len(rejected), 1)
        self.assertEqual(rejected[0]["payload"]["shopId"], self.shop.id)

    @patch("messaging.consumers.publish_event", return_value=True)
    def test_packaged_date_mismatch_publishes_offer_rejected(
        self, mock_publish
    ) -> None:
        offer = self._pending_offer(
            product_type=ProductType.PACKAGED,
            product_expiry_date=future(30),
        )

        dispatch_queue_message(
            "ms2.offer.verified",
            _envelope(
                "offer.date_verified",
                {
                    "offerId": offer.id,
                    "verificationEventId": "verify-1",
                    "verified": True,
                    "verifiedDate": "2000-01-01",
                },
            ),
        )

        offer.refresh_from_db()
        self.assertEqual(offer.status, OfferStatus.REJECTED)
        self.assertEqual(len(_events(mock_publish, "offer.rejected")), 1)

    @patch("messaging.consumers.publish_event", return_value=True)
    def test_successful_verification_does_not_publish_offer_rejected(
        self, mock_publish
    ) -> None:
        offer = self._pending_offer(product_type=ProductType.FRESH)

        dispatch_queue_message(
            "ms2.offer.verified",
            _envelope(
                "offer.date_verified",
                {
                    "offerId": offer.id,
                    "verificationEventId": "verify-1",
                    "verified": True,
                },
            ),
        )

        offer.refresh_from_db()
        self.assertEqual(offer.status, OfferStatus.ACTIVE)
        self.assertEqual(_events(mock_publish, "offer.rejected"), [])
        self.assertEqual(len(_events(mock_publish, "offer.published")), 1)

    @patch("messaging.consumers.publish_event", return_value=True)
    def test_expired_during_verification_includes_shop_id(self, mock_publish) -> None:
        offer = self._pending_offer(expires_at=past(1))

        dispatch_queue_message(
            "ms2.offer.verified",
            _envelope(
                "offer.date_verified",
                {
                    "offerId": offer.id,
                    "verificationEventId": "verify-1",
                    "verified": True,
                },
            ),
        )

        offer.refresh_from_db()
        self.assertEqual(offer.status, OfferStatus.EXPIRED)
        expired = _events(mock_publish, "offer.expired")
        self.assertEqual(len(expired), 1)
        self.assertEqual(
            expired[0]["payload"],
            {
                "offerId": offer.id,
                "merchantId": offer.merchant_id,
                "shopId": self.shop.id,
            },
        )
