"""Consumer handler tests: idempotent event application (Node parity)."""

from __future__ import annotations

import json
from unittest.mock import patch

from django.test import TestCase

from messaging.consumers import dispatch_queue_message
from trust.models import (
    DateCheck,
    EligibleReservation,
    ProcessedEvent,
    VerificationRequest,
)


def envelope(event_id: str, event_type: str, payload: dict) -> bytes:
    return json.dumps(
        {"eventId": event_id, "type": event_type, "payload": payload}
    ).encode("utf-8")


class MerchantConsumerTests(TestCase):
    def test_merchant_event_creates_then_updates_dossier(self):
        dispatch_queue_message(
            "q.ms4-trust.merchants",
            envelope(
                "evt-merchant-1",
                "merchant.submitted",
                {
                    "shopId": "shop-ev-1",
                    "userId": "user-ev-1",
                    "shopName": "Boutique Événement",
                    "address": "Alger",
                },
            ),
        )
        dossier = VerificationRequest.objects.get(shop_id="shop-ev-1")
        self.assertEqual(dossier.status, "PENDING")
        self.assertEqual(dossier.shop_name, "Boutique Événement")

        # A later documents event updates the same dossier.
        dispatch_queue_message(
            "q.ms4-trust.merchants",
            envelope(
                "evt-merchant-2",
                "shop.documents_uploaded",
                {
                    "shopId": "shop-ev-1",
                    "userId": "user-ev-1",
                    "documents": [{"filename": "rc.pdf"}],
                    "documentsCount": 1,
                },
            ),
        )
        dossier.refresh_from_db()
        self.assertEqual(dossier.documents_count, 1)
        self.assertEqual(VerificationRequest.objects.filter(shop_id="shop-ev-1").count(), 1)

    def test_duplicate_event_id_is_ignored(self):
        body = envelope(
            "evt-dup-1",
            "shop.created",
            {"shopId": "shop-dup", "userId": "user-dup", "shopName": "Doublon"},
        )
        dispatch_queue_message("q.ms4-trust.merchants", body)
        dispatch_queue_message("q.ms4-trust.merchants", body)
        self.assertEqual(VerificationRequest.objects.filter(shop_id="shop-dup").count(), 1)
        self.assertEqual(ProcessedEvent.objects.filter(event_id="evt-dup-1").count(), 1)


class ReservationConsumerTests(TestCase):
    def test_picked_up_event_marks_eligible(self):
        dispatch_queue_message(
            "q.ms4-trust.reservations",
            envelope(
                "evt-resa-1",
                "reservation.created",
                {
                    "reservationId": "resa-ev-1",
                    "customerId": "cust-ev-1",
                    "shopId": "shop-ev-9",
                    "offerId": "offer-ev-1",
                },
            ),
        )
        dispatch_queue_message(
            "q.ms4-trust.reservations",
            envelope(
                "evt-resa-2",
                "reservation.picked_up",
                {
                    "reservationId": "resa-ev-1",
                    "customerId": "cust-ev-1",
                    "shopId": "shop-ev-9",
                    "offerId": "offer-ev-1",
                    "completedAt": "2026-12-14T10:00:00Z",
                },
            ),
        )
        eligible = EligibleReservation.objects.get(reservation_id="resa-ev-1")
        self.assertTrue(eligible.picked_up)
        self.assertEqual(eligible.status, "PICKED_UP")

    def test_late_created_event_does_not_downgrade_pickup(self):
        dispatch_queue_message(
            "q.ms4-trust.reservations",
            envelope(
                "evt-resa-3",
                "reservation.picked_up",
                {
                    "reservationId": "resa-ev-2",
                    "customerId": "cust-ev-2",
                    "shopId": "shop-ev-9",
                    "offerId": "offer-ev-1",
                },
            ),
        )
        dispatch_queue_message(
            "q.ms4-trust.reservations",
            envelope(
                "evt-resa-4",
                "reservation.created",
                {
                    "reservationId": "resa-ev-2",
                    "customerId": "cust-ev-2",
                    "shopId": "shop-ev-9",
                    "offerId": "offer-ev-1",
                },
            ),
        )
        eligible = EligibleReservation.objects.get(reservation_id="resa-ev-2")
        self.assertEqual(eligible.status, "PICKED_UP")


class OfferOcrConsumerTests(TestCase):
    def test_missing_photo_goes_to_manual_review_and_publishes(self):
        with patch("messaging.consumers.publish_trust_event") as publish:
            dispatch_queue_message(
                "q.ms4-trust.ocr",
                envelope(
                    "evt-ocr-1",
                    "offer.needs_verification",
                    {
                        "offerId": "offer-ocr-1",
                        "shopId": "shop-ev-9",
                        "typedExpiryDate": "2027-03-01",
                        "photoUrl": "",
                    },
                ),
            )
        check = DateCheck.objects.get(offer_id="offer-ocr-1")
        self.assertEqual(check.status, "MANUAL_REVIEW")
        publish.assert_called_once()
        self.assertEqual(publish.call_args.args[0], "offer.manual_review")
