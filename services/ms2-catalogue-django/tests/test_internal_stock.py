"""Phase 3.4 tests: /internal/offers/{id}/{reserve,release,pickup} & idempotency."""

from __future__ import annotations

import threading
import uuid
from concurrent.futures import ThreadPoolExecutor
from unittest.mock import patch

from django.conf import settings
from django.db import connections
from django.test import override_settings
from rest_framework.test import APIClient, APITestCase, APITransactionTestCase

from catalogue.models import Offer, OfferStatus
from inventory.models import MovementType, StockMovement
from shops.models import ShopSnapshot, ShopStatus

from .api_helpers import (
    OTHER_MERCHANT_ID,
    OTHER_SHOP_ID,
    assert_error,
    future,
    make_category,
    make_offer,
    make_shop,
    past,
)


def res_id(n: int) -> str:
    return str(uuid.UUID(f"aaaaaaaa-aaaa-4aaa-8aaa-{n:012d}"))


class InternalStockTests(APITestCase):
    def setUp(self):
        self.category = make_category()
        self.shop = make_shop(sales_count=10)
        self.offer = make_offer(
            self.shop,
            self.category,
            quantity_available=5,
            quantity_initial=5,
            status=OfferStatus.ACTIVE,
        )
        self.valid_headers = {"HTTP_X_INTERNAL_API_KEY": settings.INTERNAL_API_KEY}

    def post_internal(self, path: str, payload: dict, *, headers: dict | None = None):
        extra = self.valid_headers if headers is None else headers
        return self.client.post(path, payload, format="json", **extra)

    def reserve_url(self, offer_id: str | None = None) -> str:
        return f"/internal/offers/{offer_id or self.offer.id}/reserve"

    def release_url(self, offer_id: str | None = None) -> str:
        return f"/internal/offers/{offer_id or self.offer.id}/release"

    def pickup_url(self, offer_id: str | None = None) -> str:
        return f"/internal/offers/{offer_id or self.offer.id}/pickup"

    # ── 1-3. Internal API Key Authentication ──────────────────────────────────
    def test_missing_or_invalid_internal_api_key_rejected_on_all_endpoints(self):
        payload = {"quantity": 1, "reservationId": res_id(1)}
        for url in (self.reserve_url(), self.release_url(), self.pickup_url()):
            with self.subTest(url=url, case="missing"):
                assert_error(
                    self,
                    self.post_internal(url, payload, headers={}),
                    401,
                    "UNAUTHORIZED",
                    "Missing or invalid internal API key.",
                )
            with self.subTest(url=url, case="wrong_length"):
                assert_error(
                    self,
                    self.post_internal(
                        url, payload, headers={"HTTP_X_INTERNAL_API_KEY": "wrong"}
                    ),
                    401,
                    "UNAUTHORIZED",
                    "Missing or invalid internal API key.",
                )
            with self.subTest(url=url, case="wrong_same_length"):
                wrong_same = "X" * len(settings.INTERNAL_API_KEY)
                assert_error(
                    self,
                    self.post_internal(
                        url,
                        payload,
                        headers={"HTTP_X_INTERNAL_API_KEY": wrong_same},
                    ),
                    401,
                    "UNAUTHORIZED",
                    "Missing or invalid internal API key.",
                )

    def test_empty_configured_internal_key_never_allows_requests(self):
        with override_settings(INTERNAL_API_KEY=""):
            assert_error(
                self,
                self.post_internal(
                    self.reserve_url(),
                    {"quantity": 1, "reservationId": res_id(2)},
                    headers={"HTTP_X_INTERNAL_API_KEY": ""},
                ),
                401,
                "UNAUTHORIZED",
                "Missing or invalid internal API key.",
            )

    def test_validation_mirrors_zod_with_invalid_request_body_message(self):
        body = assert_error(
            self,
            self.post_internal(
                self.reserve_url(),
                {"quantity": 0, "reservationId": "not-a-uuid"},
            ),
            400,
            "BAD_REQUEST",
            "Invalid request body",
        )
        fields = body["error"]["details"]["issues"]["fieldErrors"]
        self.assertEqual(fields["quantity"], ["Number must be greater than 0"])
        self.assertEqual(fields["reservationId"], ["Invalid uuid"])

    # ── 4, 7, 8, 12, 13. Reserve lifecycle & idempotency ──────────────────────
    @patch("inventory.services.publish_event", return_value=True)
    def test_reserve_decrements_stock_records_movement_and_marks_sold_out(
        self, mock_publish
    ):
        rid1 = res_id(10)
        res1 = self.post_internal(
            self.reserve_url(), {"quantity": 2, "reservationId": rid1}
        )
        self.assertEqual(res1.status_code, 200, res1.content)
        self.assertEqual(res1.json(), {"data": {"reserved": True, "idempotent": False}})

        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 3)
        self.assertEqual(self.offer.status, OfferStatus.ACTIVE)
        mock_publish.assert_not_called()

        # Reserve remaining 3 -> quantity_available=0, status=SOLD_OUT + offer.sold_out event
        rid2 = res_id(11)
        res2 = self.post_internal(
            self.reserve_url(), {"quantity": 3, "reservationId": rid2}
        )
        self.assertEqual(res2.status_code, 200, res2.content)
        self.assertEqual(res2.json(), {"data": {"reserved": True, "idempotent": False}})

        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 0)
        self.assertEqual(self.offer.status, OfferStatus.SOLD_OUT)
        mock_publish.assert_called_once()
        event = mock_publish.call_args[0][0]
        self.assertEqual(event["type"], "offer.sold_out")
        self.assertEqual(
            event["payload"],
            {"offerId": self.offer.id, "merchantId": self.offer.merchant_id},
        )

        # Duplicate reserve of rid1 and rid2 return idempotent=True without touching stock or events
        mock_publish.reset_mock()
        dup1 = self.post_internal(
            self.reserve_url(), {"quantity": 2, "reservationId": rid1}
        )
        dup2 = self.post_internal(
            self.reserve_url(), {"quantity": 3, "reservationId": rid2}
        )
        self.assertEqual(dup1.json(), {"data": {"reserved": True, "idempotent": True}})
        self.assertEqual(dup2.json(), {"data": {"reserved": True, "idempotent": True}})
        self.assertEqual(
            StockMovement.objects.filter(movement_type=MovementType.RESERVE).count(), 2
        )
        mock_publish.assert_not_called()

        # Duplicate reservationId with mismatched quantity or offerId -> 409 CONFLICT
        assert_error(
            self,
            self.post_internal(
                self.reserve_url(), {"quantity": 1, "reservationId": rid1}
            ),
            409,
            "CONFLICT",
            "This reservation ID was already used with different offer or quantity details.",
        )
        other_shop = make_shop(id=OTHER_SHOP_ID, merchant_id=OTHER_MERCHANT_ID)
        other_offer = make_offer(other_shop, self.category)
        assert_error(
            self,
            self.post_internal(
                self.reserve_url(other_offer.id),
                {"quantity": 2, "reservationId": rid1},
            ),
            409,
            "CONFLICT",
            "This reservation ID was already used with different offer or quantity details.",
        )

    def test_reserve_eligibility_and_insufficient_stock_guards(self):
        # Missing offer -> 404
        assert_error(
            self,
            self.post_internal(
                self.reserve_url("missing-offer"),
                {"quantity": 1, "reservationId": res_id(20)},
            ),
            404,
            "NOT_FOUND",
            "Offer not found.",
        )

        # Insufficient stock -> 409 and stock unchanged
        assert_error(
            self,
            self.post_internal(
                self.reserve_url(),
                {"quantity": 6, "reservationId": res_id(21)},
            ),
            409,
            "CONFLICT",
            "Insufficient stock available.",
        )
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 5)
        self.assertEqual(StockMovement.objects.count(), 0)

        # Ineligible statuses
        for bad_status in (
            OfferStatus.DRAFT,
            OfferStatus.PENDING_VERIFICATION,
            OfferStatus.SOLD_OUT,
            OfferStatus.EXPIRED,
            OfferStatus.WITHDRAWN,
        ):
            self.offer.status = bad_status
            self.offer.save()
            assert_error(
                self,
                self.post_internal(
                    self.reserve_url(),
                    {"quantity": 1, "reservationId": res_id(22)},
                ),
                409,
                "CONFLICT",
                f"Offer is not active (status: {bad_status}).",
            )

        # Deadline passed
        self.offer.status = OfferStatus.ACTIVE
        self.offer.expires_at = past(1)
        self.offer.save()
        assert_error(
            self,
            self.post_internal(
                self.reserve_url(),
                {"quantity": 1, "reservationId": res_id(23)},
            ),
            409,
            "CONFLICT",
            "The pickup deadline for this offer has already passed.",
        )

        # Product expiry passed
        self.offer.expires_at = future(1)
        self.offer.product_expiry_date = past(1)
        self.offer.save()
        assert_error(
            self,
            self.post_internal(
                self.reserve_url(),
                {"quantity": 1, "reservationId": res_id(24)},
            ),
            409,
            "CONFLICT",
            "The product has expired.",
        )

        # Inactive shop
        self.offer.product_expiry_date = future(2)
        self.offer.save()
        self.shop.status = ShopStatus.SUSPENDED
        self.shop.save()
        assert_error(
            self,
            self.post_internal(
                self.reserve_url(),
                {"quantity": 1, "reservationId": res_id(25)},
            ),
            409,
            "CONFLICT",
            "The merchant shop is currently not active.",
        )

    # ── 5, 9, 11, 13. Release lifecycle, idempotency & reactivation guards ────
    @patch("inventory.services.publish_event", return_value=True)
    def test_release_restores_stock_reactivates_sold_out_and_is_idempotent(
        self, _mock_publish
    ):
        rid = res_id(30)
        self.post_internal(self.reserve_url(), {"quantity": 5, "reservationId": rid})
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 0)
        self.assertEqual(self.offer.status, OfferStatus.SOLD_OUT)

        rel = self.post_internal(self.release_url(), {"quantity": 5, "reservationId": rid})
        self.assertEqual(rel.status_code, 200, rel.content)
        self.assertEqual(rel.json(), {"data": {"released": True, "idempotent": False}})

        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 5)
        self.assertEqual(self.offer.status, OfferStatus.ACTIVE)
        movement = StockMovement.objects.get(
            reservation_id=rid, movement_type=MovementType.RELEASE
        )
        self.assertEqual(movement.quantity, 5)
        self.assertEqual(movement.offer_id, self.offer.id)

        # Duplicate release -> idempotent=True, stock stays at 5 (never exceeds quantity_initial)
        dup = self.post_internal(self.release_url(), {"quantity": 5, "reservationId": rid})
        self.assertEqual(dup.status_code, 200)
        self.assertEqual(dup.json(), {"data": {"released": True, "idempotent": True}})
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 5)

        # Conflicting duplicate release -> 409
        assert_error(
            self,
            self.post_internal(
                self.release_url(), {"quantity": 2, "reservationId": rid}
            ),
            409,
            "CONFLICT",
            "This reservation ID was already released with different offer or quantity details.",
        )

    @patch("inventory.services.publish_event", return_value=True)
    def test_release_does_not_reactivate_sold_out_when_expired_or_shop_inactive(
        self, _mock_publish
    ):
        rid_expired_product = res_id(31)
        self.post_internal(
            self.reserve_url(), {"quantity": 5, "reservationId": rid_expired_product}
        )
        self.offer.refresh_from_db()
        self.offer.product_expiry_date = past(1)
        self.offer.save()

        res = self.post_internal(
            self.release_url(), {"quantity": 5, "reservationId": rid_expired_product}
        )
        self.assertEqual(res.status_code, 200)
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 5)
        self.assertEqual(self.offer.status, OfferStatus.SOLD_OUT)

        # Reset and test suspended shop prevents reactivation
        rid_shop_suspended = res_id(32)
        self.offer.product_expiry_date = future(2)
        self.offer.status = OfferStatus.ACTIVE
        self.offer.save()
        self.post_internal(
            self.reserve_url(), {"quantity": 5, "reservationId": rid_shop_suspended}
        )
        self.shop.status = ShopStatus.SUSPENDED
        self.shop.save()

        res2 = self.post_internal(
            self.release_url(), {"quantity": 5, "reservationId": rid_shop_suspended}
        )
        self.assertEqual(res2.status_code, 200)
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 5)
        self.assertEqual(self.offer.status, OfferStatus.SOLD_OUT)

    def test_release_sequence_and_bounds_errors(self):
        # Release without matching reservation -> 400 BAD_REQUEST
        assert_error(
            self,
            self.post_internal(
                self.release_url(), {"quantity": 1, "reservationId": res_id(40)}
            ),
            400,
            "BAD_REQUEST",
            "No matching reservation exists to release.",
        )

        # Reserve 2, try to release wrong quantity or wrong offerId -> 409 CONFLICT
        rid = res_id(41)
        self.post_internal(self.reserve_url(), {"quantity": 2, "reservationId": rid})
        assert_error(
            self,
            self.post_internal(
                self.release_url(), {"quantity": 1, "reservationId": rid}
            ),
            409,
            "CONFLICT",
            "The offer ID or quantity does not match the original reservation.",
        )
        other_shop = make_shop(id=OTHER_SHOP_ID, merchant_id=OTHER_MERCHANT_ID)
        other_offer = make_offer(other_shop, self.category)
        assert_error(
            self,
            self.post_internal(
                self.release_url(other_offer.id),
                {"quantity": 2, "reservationId": rid},
            ),
            409,
            "CONFLICT",
            "The offer ID or quantity does not match the original reservation.",
        )

        # Release that would exceed quantity_initial (e.g. merchant adjusted initial down) -> 409
        self.offer.refresh_from_db()
        self.offer.quantity_initial = 4  # available=3, 3 + 2 = 5 > 4
        self.offer.save()
        assert_error(
            self,
            self.post_internal(
                self.release_url(), {"quantity": 2, "reservationId": rid}
            ),
            409,
            "CONFLICT",
            "Releasing this quantity would exceed the offer initial stock.",
        )
        self.assertFalse(
            StockMovement.objects.filter(
                reservation_id=rid, movement_type=MovementType.RELEASE
            ).exists()
        )

    def test_pickup_rolls_back_movement_when_shop_update_fails(self):
        rid = res_id(72)
        self.post_internal(self.reserve_url(), {"quantity": 2, "reservationId": rid})
        with patch.object(
            ShopSnapshot.objects, "filter", side_effect=RuntimeError("db failure")
        ):
            res = self.post_internal(
                self.pickup_url(), {"quantity": 2, "reservationId": rid}
            )
        self.assertEqual(res.status_code, 500)
        self.shop.refresh_from_db()
        self.assertEqual(self.shop.sales_count, 10)
        self.assertFalse(
            StockMovement.objects.filter(
                reservation_id=rid, movement_type=MovementType.PICKUP
            ).exists()
        )

    # ── 6, 10, 11. Pickup lifecycle, idempotency & mutual exclusion with release ─
    def test_pickup_increments_sales_count_once_and_blocks_release_afterwards(self):
        rid = res_id(50)
        self.post_internal(self.reserve_url(), {"quantity": 2, "reservationId": rid})

        pick = self.post_internal(
            self.pickup_url(), {"quantity": 2, "reservationId": rid}
        )
        self.assertEqual(pick.status_code, 200, pick.content)
        self.assertEqual(pick.json(), {"data": {"pickedUp": True, "idempotent": False}})

        self.offer.refresh_from_db()
        self.shop.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 3)  # unchanged on pickup
        self.assertEqual(self.shop.sales_count, 11)  # incremented by 1 (not quantity)
        self.assertTrue(
            StockMovement.objects.filter(
                offer=self.offer,
                reservation_id=rid,
                movement_type=MovementType.PICKUP,
                quantity=2,
            ).exists()
        )

        # Duplicate pickup -> idempotent=True, sales_count remains 11
        dup = self.post_internal(
            self.pickup_url(), {"quantity": 2, "reservationId": rid}
        )
        self.assertEqual(dup.status_code, 200)
        self.assertEqual(dup.json(), {"data": {"pickedUp": True, "idempotent": True}})
        self.shop.refresh_from_db()
        self.assertEqual(self.shop.sales_count, 11)

        # Duplicate pickup with mismatch -> 409 CONFLICT
        assert_error(
            self,
            self.post_internal(
                self.pickup_url(), {"quantity": 1, "reservationId": rid}
            ),
            409,
            "CONFLICT",
            "This reservation ID was already recorded with different pickup details.",
        )

        # Releasing after pickup must be rejected -> 409 CONFLICT and stock stays at 3
        assert_error(
            self,
            self.post_internal(
                self.release_url(), {"quantity": 2, "reservationId": rid}
            ),
            409,
            "CONFLICT",
            "This reservation was already confirmed as picked up; stock cannot be released.",
        )
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 3)

    def test_pickup_blocked_after_release_or_without_reservation(self):
        # Missing reservation -> 400
        assert_error(
            self,
            self.post_internal(
                self.pickup_url(), {"quantity": 1, "reservationId": res_id(60)}
            ),
            400,
            "BAD_REQUEST",
            "No matching reservation exists for this pickup.",
        )

        # Reserve -> mismatch -> 409
        rid_mismatch = res_id(61)
        self.post_internal(
            self.reserve_url(), {"quantity": 2, "reservationId": rid_mismatch}
        )
        assert_error(
            self,
            self.post_internal(
                self.pickup_url(), {"quantity": 1, "reservationId": rid_mismatch}
            ),
            409,
            "CONFLICT",
            "The offer ID or quantity does not match the original reservation.",
        )

        # Reserve -> release -> pickup must fail with 409 CONFLICT
        rid_released = res_id(62)
        self.post_internal(
            self.reserve_url(), {"quantity": 2, "reservationId": rid_released}
        )
        self.post_internal(
            self.release_url(), {"quantity": 2, "reservationId": rid_released}
        )
        assert_error(
            self,
            self.post_internal(
                self.pickup_url(), {"quantity": 2, "reservationId": rid_released}
            ),
            409,
            "CONFLICT",
            "This reservation was already cancelled and released; pickup cannot be recorded.",
        )

    # ── 15. Database rollback on failure ──────────────────────────────────────
    def test_reserve_rolls_back_stock_decrement_when_movement_insert_fails(self):
        rid = res_id(70)
        with patch.object(
            StockMovement.objects, "create", side_effect=RuntimeError("db failure")
        ):
            res = self.post_internal(
                self.reserve_url(), {"quantity": 3, "reservationId": rid}
            )
        self.assertEqual(res.status_code, 500)
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 5)
        self.assertEqual(self.offer.status, OfferStatus.ACTIVE)
        self.assertEqual(StockMovement.objects.count(), 0)

    def test_release_rolls_back_stock_restore_when_movement_insert_fails(self):
        rid = res_id(71)
        self.post_internal(self.reserve_url(), {"quantity": 3, "reservationId": rid})
        with patch.object(
            StockMovement.objects, "create", side_effect=RuntimeError("db failure")
        ):
            res = self.post_internal(
                self.release_url(), {"quantity": 3, "reservationId": rid}
            )
        self.assertEqual(res.status_code, 500)
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 2)
        self.assertFalse(
            StockMovement.objects.filter(
                reservation_id=rid, movement_type=MovementType.RELEASE
            ).exists()
        )

    def test_pickup_rolls_back_movement_when_shop_update_fails(self):
        rid = res_id(72)
        self.post_internal(self.reserve_url(), {"quantity": 2, "reservationId": rid})
        with patch.object(
            ShopSnapshot.objects, "filter", side_effect=RuntimeError("db failure")
        ):
            res = self.post_internal(
                self.pickup_url(), {"quantity": 2, "reservationId": rid}
            )
        self.assertEqual(res.status_code, 500)
        self.shop.refresh_from_db()
        self.assertEqual(self.shop.sales_count, 10)
        self.assertFalse(
            StockMovement.objects.filter(
                reservation_id=rid, movement_type=MovementType.PICKUP
            ).exists()
        )


class InternalStockConcurrencyTests(APITransactionTestCase):
    """Multi-threaded concurrency tests using real committed transactions."""

    def setUp(self):
        self.category = make_category()
        self.shop = make_shop(sales_count=0)
        self.offer = make_offer(
            self.shop,
            self.category,
            quantity_available=5,
            quantity_initial=5,
            status=OfferStatus.ACTIVE,
        )

    def _threaded_post(self, url: str, payload: dict):
        client = APIClient()
        try:
            return client.post(
                url,
                payload,
                format="json",
                HTTP_X_INTERNAL_API_KEY=settings.INTERNAL_API_KEY,
            )
        finally:
            connections.close_all()

    def test_concurrent_reservations_cannot_oversell_stock(self):
        url = f"/internal/offers/{self.offer.id}/reserve"
        barrier = threading.Barrier(2)

        def call(rid: str):
            barrier.wait()
            return self._threaded_post(
                url, {"quantity": 3, "reservationId": rid}
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(call, res_id(101))
            f2 = pool.submit(call, res_id(102))
            r1, r2 = f1.result(), f2.result()

        statuses = sorted([r1.status_code, r2.status_code])
        self.assertEqual(statuses, [200, 409])

        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 2)
        self.assertEqual(
            StockMovement.objects.filter(
                offer=self.offer, movement_type=MovementType.RESERVE
            ).count(),
            1,
        )

    def test_concurrent_duplicate_reservation_id_is_idempotent(self):
        url = f"/internal/offers/{self.offer.id}/reserve"
        duplicate_rid = res_id(103)
        barrier = threading.Barrier(2)

        def call():
            barrier.wait()
            return self._threaded_post(
                url, {"quantity": 2, "reservationId": duplicate_rid}
            )

        with ThreadPoolExecutor(max_workers=2) as pool:
            f1 = pool.submit(call)
            f2 = pool.submit(call)
            r1, r2 = f1.result(), f2.result()

        self.assertEqual(r1.status_code, 200, r1.content)
        self.assertEqual(r2.status_code, 200, r2.content)
        self.assertEqual(
            sorted([r1.json()["data"]["idempotent"], r2.json()["data"]["idempotent"]]),
            [False, True],
        )

        self.offer.refresh_from_db()
        self.assertEqual(self.offer.quantity_available, 3)
        self.assertEqual(
            StockMovement.objects.filter(
                reservation_id=duplicate_rid, movement_type=MovementType.RESERVE
            ).count(),
            1,
        )
