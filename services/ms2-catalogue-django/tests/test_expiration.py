"""Tests for offer expiration job, Africa/Algiers cutoff, and management command."""

from __future__ import annotations

from datetime import datetime, timezone as dt_timezone
from io import StringIO
from unittest.mock import patch

from django.core.management import call_command
from django.test import TestCase

from catalogue.expiration import check_and_expire_offers, is_offer_expired
from catalogue.models import OfferStatus
from common.algiers import algiers_end_of_day
from tests.api_helpers import future, make_category, make_offer, make_shop, past


class ExpirationProcessorTests(TestCase):
    def test_algiers_end_of_day_boundary_for_same_day_expiry(self) -> None:
        shop = make_shop()
        cat = make_category()

        # 2026-06-15 10:00 Algiers == 09:00 UTC -> Algiers end-of-day is 22:59:59.999 UTC
        product_dt = datetime(2026, 6, 15, 9, 0, 0, tzinfo=dt_timezone.utc)
        end_of_day = algiers_end_of_day(product_dt)
        self.assertEqual(
            end_of_day,
            datetime(2026, 6, 15, 22, 59, 59, 999000, tzinfo=dt_timezone.utc),
        )

        # Evaluate directly against is_offer_expired with expires_at strictly after boundary.
        offer = make_offer(
            shop,
            cat,
            same_day_expiry=True,
            expires_at=datetime(2026, 6, 16, 10, 0, 0, tzinfo=dt_timezone.utc),
            product_expiry_date=datetime(2026, 6, 15, 22, 59, 59, 0, tzinfo=dt_timezone.utc),
        )
        before_cutoff = datetime(2026, 6, 15, 22, 59, 58, 0, tzinfo=dt_timezone.utc)
        at_cutoff = datetime(2026, 6, 15, 22, 59, 59, 999000, tzinfo=dt_timezone.utc)

        self.assertFalse(is_offer_expired(offer, before_cutoff))
        self.assertTrue(is_offer_expired(offer, at_cutoff))

    @patch("catalogue.expiration.publish_event", return_value=True)
    def test_check_and_expire_offers_transitions_once_and_emits_events(self, mock_publish) -> None:
        shop = make_shop()
        cat = make_category()

        expired_active = make_offer(shop, cat, status=OfferStatus.ACTIVE, expires_at=past(1))
        expired_pending = make_offer(
            shop, cat, status=OfferStatus.PENDING_VERIFICATION, product_expiry_date=past(1)
        )
        live_offer = make_offer(shop, cat, status=OfferStatus.ACTIVE, expires_at=future(2))
        draft_expired = make_offer(shop, cat, status=OfferStatus.DRAFT, expires_at=past(1))

        results = check_and_expire_offers()
        expired_ids = {item["offerId"] for item in results}

        self.assertEqual(expired_ids, {expired_active.id, expired_pending.id})
        self.assertEqual(mock_publish.call_count, 2)
        for call_args in mock_publish.call_args_list:
            evt = call_args.args[0]
            self.assertEqual(evt["type"], "offer.expired")
            self.assertEqual(evt["payload"]["merchantId"], shop.merchant_id)
            self.assertEqual(evt["payload"]["shopId"], shop.id)

        expired_active.refresh_from_db()
        expired_pending.refresh_from_db()
        live_offer.refresh_from_db()
        draft_expired.refresh_from_db()

        self.assertEqual(expired_active.status, OfferStatus.EXPIRED)
        self.assertIsNotNone(expired_active.expired_at)
        self.assertEqual(expired_pending.status, OfferStatus.EXPIRED)
        self.assertIsNotNone(expired_pending.expired_at)
        self.assertEqual(live_offer.status, OfferStatus.ACTIVE)
        self.assertEqual(draft_expired.status, OfferStatus.DRAFT)

        # Idempotent second run emits no duplicate offer.expired events.
        second_results = check_and_expire_offers()
        self.assertEqual(second_results, [])
        self.assertEqual(mock_publish.call_count, 2)

    @patch("catalogue.expiration.publish_event", return_value=True)
    def test_expire_offers_management_command(self, mock_publish) -> None:
        shop = make_shop()
        cat = make_category()
        make_offer(shop, cat, status=OfferStatus.ACTIVE, expires_at=past(1))

        out = StringIO()
        call_command("expire_offers", stdout=out)

        self.assertIn("Expired 1 offer(s).", out.getvalue())
        self.assertEqual(mock_publish.call_count, 1)
