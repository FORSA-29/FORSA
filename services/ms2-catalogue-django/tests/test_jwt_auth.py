"""Comprehensive RS256 JWT verification, key caching, and route-protection tests."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import urllib.error
import uuid
from datetime import datetime, timedelta, timezone as dt_timezone
from unittest.mock import MagicMock, patch

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from django.test import override_settings
from rest_framework.test import APITestCase

from common.auth import (
    get_active_public_key,
    has_ms1_public_key,
    refresh_ms1_public_key,
    reset_public_key_cache,
    set_active_public_key,
)
from tests.api_helpers import (
    DEFAULT_MERCHANT_ID,
    DEFAULT_SHOP_ID,
    OTHER_MERCHANT_ID,
    OTHER_SHOP_ID,
    assert_error,
    future,
    make_category,
    make_offer,
    make_shop,
)


def _generate_rsa_pair() -> tuple[bytes, str]:
    private_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    private_pem = private_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    )
    public_pem = (
        private_key.public_key()
        .public_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PublicFormat.SubjectPublicKeyInfo,
        )
        .decode("utf-8")
    )
    return private_pem, public_pem


PRIVATE_KEY_1, PUBLIC_KEY_1 = _generate_rsa_pair()
PRIVATE_KEY_2, PUBLIC_KEY_2 = _generate_rsa_pair()


def _sign_token(
    payload: dict,
    *,
    private_key: bytes | str = PRIVATE_KEY_1,
    algorithm: str = "RS256",
) -> str:
    return jwt.encode(payload, private_key, algorithm=algorithm)


def _merchant_payload(**overrides) -> dict:
    now = datetime.now(dt_timezone.utc)
    claims = {
        "sub": DEFAULT_MERCHANT_ID,
        "role": "MERCHANT",
        "email": "merchant@forsa.dz",
        "fullName": "Boutique Test",
        "emailVerified": True,
        "merchantStatus": "APPROVED",
        "shopId": DEFAULT_SHOP_ID,
        "iss": "forsa-ms1-accounts",
        "iat": int(now.timestamp()),
        "exp": int((now + timedelta(hours=1)).timestamp()),
    }
    claims.update(overrides)
    return claims


def _iso(dt) -> str:
    return dt.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _mock_http_response(body: str, status: int = 200):
    resp = MagicMock()
    resp.status = status
    resp.read.return_value = body.encode("utf-8")
    resp.__enter__.return_value = resp
    resp.__exit__.return_value = False
    return resp


class MS1PublicKeyLoaderTests(APITestCase):
    def setUp(self) -> None:
        reset_public_key_cache()

    def tearDown(self) -> None:
        reset_public_key_cache()

    @override_settings(MS1_PUBLIC_KEY_URL="http://ms1:3001/api/auth/public-key", MS1_JWT_PUBLIC_KEY="")
    @patch("common.auth.urllib.request.urlopen")
    def test_fetches_and_caches_public_key_with_cooldown(self, mock_urlopen) -> None:
        mock_urlopen.return_value = _mock_http_response(json.dumps({"publicKey": PUBLIC_KEY_1}))

        first = refresh_ms1_public_key()
        second = refresh_ms1_public_key()

        self.assertEqual(first, PUBLIC_KEY_1.strip())
        self.assertEqual(second, PUBLIC_KEY_1.strip())
        mock_urlopen.assert_called_once()
        self.assertTrue(has_ms1_public_key())

        health = self.client.get("/health").json()
        self.assertEqual(health["authKey"], "loaded")

    @override_settings(
        MS1_PUBLIC_KEY_URL="http://ms1:3001/api/auth/public-key",
        MS1_JWT_PUBLIC_KEY=PUBLIC_KEY_1,
        JWT_PUBLIC_KEY="",
    )
    @patch(
        "common.auth.urllib.request.urlopen",
        side_effect=urllib.error.URLError("ms1 unreachable"),
    )
    def test_falls_back_to_configured_pem_when_url_unavailable(self, _mock_urlopen) -> None:
        key = refresh_ms1_public_key()
        self.assertEqual(key, PUBLIC_KEY_1.strip())
        self.assertEqual(get_active_public_key(), PUBLIC_KEY_1.strip())

        shop = make_shop()
        token = _sign_token(_merchant_payload())
        resp = self.client.get(
            "/api/merchant/dashboard",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(resp.json()["data"]["shops"][0]["id"], shop.id)

    @override_settings(MS1_PUBLIC_KEY_URL="http://ms1:3001/api/auth/public-key", MS1_JWT_PUBLIC_KEY="")
    @patch(
        "common.auth.urllib.request.urlopen",
        side_effect=urllib.error.URLError("ms1 down"),
    )
    def test_returns_503_retry_after_when_no_key_available(self, _mock_urlopen) -> None:
        token = _sign_token(_merchant_payload())
        resp = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        assert_error(
            self,
            resp,
            503,
            "AUTH_KEY_UNAVAILABLE",
            "Authentication service temporarily unavailable",
        )
        self.assertEqual(resp["Retry-After"], "30")

    @override_settings(
        MS1_PUBLIC_KEY_URL="http://ms1:3001/api/auth/public-key",
        MS1_JWT_PUBLIC_KEY="",
        KEY_REFRESH_COOLDOWN_SECONDS=0.0,
    )
    @patch("common.auth.urllib.request.urlopen")
    def test_key_rotation_refreshes_on_signature_mismatch(self, mock_urlopen) -> None:
        mock_urlopen.side_effect = [
            _mock_http_response(json.dumps({"publicKey": PUBLIC_KEY_1})),
            _mock_http_response(json.dumps({"publicKey": PUBLIC_KEY_2})),
        ]
        # Prime cache with KEY_1
        self.assertEqual(refresh_ms1_public_key(), PUBLIC_KEY_1.strip())

        # Token signed with rotated KEY_2 triggers refresh and succeeds.
        token = _sign_token(_merchant_payload(), private_key=PRIVATE_KEY_2)
        resp = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(resp.status_code, 200, resp.content)
        self.assertEqual(mock_urlopen.call_count, 2)

    @override_settings(
        MS1_PUBLIC_KEY_URL="http://10.0.0.11:3001/api/auth/public-key",
        MS1_JWT_PUBLIC_KEY="",
    )
    @patch("common.auth.urllib.request.urlopen")
    def test_tries_fallback_urls_when_primary_url_fails(self, mock_urlopen) -> None:
        mock_urlopen.side_effect = [
            urllib.error.URLError("unreachable 10.0.0.11"),
            _mock_http_response(json.dumps({"publicKey": PUBLIC_KEY_1})),
        ]
        key = refresh_ms1_public_key()
        self.assertEqual(key, PUBLIC_KEY_1.strip())
        self.assertEqual(mock_urlopen.call_count, 2)


@override_settings(
    MS1_PUBLIC_KEY_URL="http://ms1:3001/api/auth/public-key",
    MS1_JWT_PUBLIC_KEY=PUBLIC_KEY_1,
)
class JWTVerificationTests(APITestCase):
    def setUp(self) -> None:
        reset_public_key_cache()
        self.category = make_category()
        self.shop = make_shop()
        self.other_shop = make_shop(
            id=OTHER_SHOP_ID,
            merchant_id=OTHER_MERCHANT_ID,
            name="Other Bakery",
        )

    def tearDown(self) -> None:
        reset_public_key_cache()

    @patch("common.auth.urllib.request.urlopen")
    def test_multiple_authenticated_requests_cache_fetched_key(self, mock_urlopen) -> None:
        reset_public_key_cache()
        mock_urlopen.return_value = _mock_http_response(PUBLIC_KEY_1)
        set_active_public_key(None)

        token = _sign_token(_merchant_payload())
        with override_settings(MS1_JWT_PUBLIC_KEY=""):
            for _ in range(5):
                resp = self.client.get(
                    "/api/offers/mine",
                    HTTP_AUTHORIZATION=f"Bearer {token}",
                )
                self.assertEqual(resp.status_code, 200)
        mock_urlopen.assert_called_once()

    def test_valid_rs256_token_allows_own_offer_lifecycle_and_blocks_other_shop(self) -> None:
        token = _sign_token(_merchant_payload())
        other_offer = make_offer(self.other_shop, self.category)

        # Create own offer with real RS256 JWT
        create_resp = self.client.post(
            "/api/offers",
            {
                "shopId": self.shop.id,
                "categoryId": self.category.id,
                "name": "Panier du soir",
                "description": "Produits frais de la journée à prix réduit.",
                "productType": "FRESH",
                "sameDayExpiry": False,
                "originalPrice": 600,
                "discountedPrice": 300,
                "quantityAvailable": 4,
                "expiresAt": _iso(future(1)),
                "productExpiryDate": _iso(future(2)),
            },
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(create_resp.status_code, 201, create_resp.content)
        own_offer_id = create_resp.json()["data"]["id"]

        # Read own dashboard and own offers
        self.assertEqual(
            self.client.get("/api/offers/mine", HTTP_AUTHORIZATION=f"Bearer {token}").status_code,
            200,
        )
        self.assertEqual(
            self.client.get("/api/merchant/dashboard", HTTP_AUTHORIZATION=f"Bearer {token}").status_code,
            200,
        )

        # Attempt to create under another merchant's shop -> 403 FORBIDDEN
        cross_create = self.client.post(
            "/api/offers",
            {
                "shopId": self.other_shop.id,
                "categoryId": self.category.id,
                "name": "Cross shop attempt",
                "description": "Tentative sur une autre boutique.",
                "productType": "FRESH",
                "sameDayExpiry": False,
                "originalPrice": 600,
                "discountedPrice": 300,
                "quantityAvailable": 2,
                "expiresAt": _iso(future(1)),
                "productExpiryDate": _iso(future(2)),
            },
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        assert_error(self, cross_create, 403, "FORBIDDEN")

        # Attempt to modify/delete another merchant's offer -> 403 FORBIDDEN
        cross_patch = self.client.patch(
            f"/api/offers/{other_offer.id}",
            {"name": "Hijacked"},
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        assert_error(self, cross_patch, 403, "FORBIDDEN")

        cross_delete = self.client.delete(
            f"/api/offers/{other_offer.id}",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        assert_error(self, cross_delete, 403, "FORBIDDEN")

        # Own offer PATCH succeeds
        own_patch = self.client.patch(
            f"/api/offers/{own_offer_id}",
            {"name": "Panier du soir modifié"},
            format="json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(own_patch.status_code, 200)

    def test_invalid_signature_is_rejected(self) -> None:
        token = _sign_token(_merchant_payload(), private_key=PRIVATE_KEY_2)
        with override_settings(MS1_PUBLIC_KEY_URL=""):
            resp = self.client.get(
                "/api/offers/mine",
                HTTP_AUTHORIZATION=f"Bearer {token}",
            )
        assert_error(self, resp, 401, "UNAUTHORIZED", "Invalid token")

    def test_expired_and_not_before_tokens_are_rejected(self) -> None:
        now = datetime.now(dt_timezone.utc)
        expired = _sign_token(
            _merchant_payload(
                exp=int((now - timedelta(minutes=5)).timestamp()),
                iat=int((now - timedelta(hours=1)).timestamp()),
            )
        )
        resp_exp = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {expired}",
        )
        assert_error(self, resp_exp, 401, "UNAUTHORIZED", "Token expired")

        immature = _sign_token(
            _merchant_payload(
                nbf=int((now + timedelta(minutes=10)).timestamp()),
            )
        )
        resp_nbf = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {immature}",
        )
        assert_error(self, resp_nbf, 401, "UNAUTHORIZED", "Invalid token")

    def test_invalid_issuer_is_rejected(self) -> None:
        token = _sign_token(_merchant_payload(iss="evil-issuer"))
        resp = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        assert_error(self, resp, 401, "UNAUTHORIZED", "Invalid token")

    def test_wrong_algorithm_hs256_and_none_are_rejected(self) -> None:
        # Plain HMAC secret signed with HS256
        hs_token = jwt.encode(_merchant_payload(), "shared-secret-key", algorithm="HS256")
        resp_hs = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {hs_token}",
        )
        assert_error(self, resp_hs, 401, "UNAUTHORIZED", "Invalid token")

        # Classic HS256 algorithm-confusion attempt using public PEM bytes as HMAC key
        def _b64(data: bytes) -> str:
            return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")

        header_b64 = _b64(json.dumps({"alg": "HS256", "typ": "JWT"}).encode("utf-8"))
        payload_b64 = _b64(json.dumps(_merchant_payload()).encode("utf-8"))
        signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
        sig_b64 = _b64(hmac.new(PUBLIC_KEY_1.encode("utf-8"), signing_input, hashlib.sha256).digest())
        confused_token = f"{header_b64}.{payload_b64}.{sig_b64}"
        resp_confused = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {confused_token}",
        )
        assert_error(self, resp_confused, 401, "UNAUTHORIZED", "Invalid token")

        none_token = jwt.encode(_merchant_payload(), key="", algorithm="none")
        resp_none = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {none_token}",
        )
        assert_error(self, resp_none, 401, "UNAUTHORIZED", "Invalid token")

    def test_missing_required_claims_and_empty_merchant_shop_id_are_rejected(self) -> None:
        # Missing emailVerified
        no_email_verified = _merchant_payload()
        del no_email_verified["emailVerified"]
        resp1 = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {_sign_token(no_email_verified)}",
        )
        assert_error(self, resp1, 401, "UNAUTHORIZED", "Invalid token")

        # Missing exp
        no_exp = _merchant_payload()
        del no_exp["exp"]
        resp2 = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {_sign_token(no_exp)}",
        )
        assert_error(self, resp2, 401, "UNAUTHORIZED", "Invalid token")

        # Missing or empty shopId for MERCHANT
        for bad_shop in (None, "", "   "):
            payload = _merchant_payload(shopId=bad_shop)
            resp = self.client.get(
                "/api/offers/mine",
                HTTP_AUTHORIZATION=f"Bearer {_sign_token(payload)}",
            )
            assert_error(self, resp, 401, "UNAUTHORIZED", "Invalid token")

    def test_customer_and_unverified_or_suspended_merchant_return_403(self) -> None:
        customer_token = _sign_token(
            _merchant_payload(role="CUSTOMER", shopId=None, merchantStatus=None)
        )
        resp_cust = self.client.get(
            "/api/offers/mine",
            HTTP_AUTHORIZATION=f"Bearer {customer_token}",
        )
        assert_error(
            self,
            resp_cust,
            403,
            "FORBIDDEN",
            "Role 'CUSTOMER' cannot access this resource.",
        )

        unverified = _sign_token(_merchant_payload(emailVerified=False))
        assert_error(
            self,
            self.client.post("/api/offers", {}, format="json", HTTP_AUTHORIZATION=f"Bearer {unverified}"),
            403,
            "FORBIDDEN",
            "Email address must be verified to perform this action.",
        )

        suspended = _sign_token(_merchant_payload(merchantStatus="SUSPENDED"))
        assert_error(
            self,
            self.client.post("/api/offers", {}, format="json", HTTP_AUTHORIZATION=f"Bearer {suspended}"),
            403,
            "FORBIDDEN",
            "Your account has been suspended. You cannot publish offers.",
        )


@override_settings(
    MS1_PUBLIC_KEY_URL="http://ms1:3001/api/auth/public-key",
    MS1_JWT_PUBLIC_KEY=PUBLIC_KEY_1,
)
class RouteProtectionMatrixTests(APITestCase):
    def setUp(self) -> None:
        reset_public_key_cache()
        self.category = make_category()
        self.shop = make_shop()
        self.offer = make_offer(self.shop, self.category)

    def tearDown(self) -> None:
        reset_public_key_cache()

    def test_public_endpoints_remain_open_without_auth_even_with_stale_bearer(self) -> None:
        stale = "Bearer not-a-real-jwt"
        self.assertEqual(self.client.get("/health").status_code, 200)
        self.assertEqual(self.client.get("/health/live").status_code, 200)
        self.assertEqual(self.client.get("/api/categories").status_code, 200)
        self.assertEqual(self.client.get("/api/categories", HTTP_AUTHORIZATION=stale).status_code, 200)
        self.assertEqual(self.client.get("/api/offers").status_code, 200)
        self.assertEqual(self.client.get("/api/offers", HTTP_AUTHORIZATION=stale).status_code, 200)
        self.assertEqual(self.client.get(f"/api/offers/{self.offer.id}").status_code, 200)

    def test_protected_routes_require_authentication(self) -> None:
        protected_calls = [
            ("get", "/api/offers/mine"),
            ("post", "/api/offers"),
            ("patch", f"/api/offers/{self.offer.id}"),
            ("delete", f"/api/offers/{self.offer.id}"),
            ("post", f"/api/offers/{self.offer.id}/photos"),
            ("post", f"/api/offers/{self.offer.id}/date-photo"),
            ("post", f"/api/offers/{self.offer.id}/submit"),
            ("post", f"/api/offers/{self.offer.id}/withdraw"),
            ("post", f"/api/offers/{self.offer.id}/stock-adjustment"),
            ("get", "/api/merchant/dashboard"),
        ]
        for method, path in protected_calls:
            resp = getattr(self.client, method)(path)
            assert_error(self, resp, 401, "UNAUTHORIZED", "Authentication token required.")

    @override_settings(INTERNAL_API_KEY="phase36-internal-secret-value-at-least-32-chars")
    def test_internal_endpoints_require_internal_api_key_only(self) -> None:
        path = f"/internal/offers/{self.offer.id}/reserve"
        body = {"quantity": 1, "reservationId": str(uuid.uuid4())}

        # Missing internal key -> 401
        assert_error(
            self,
            self.client.post(path, body, format="json"),
            401,
            "UNAUTHORIZED",
            "Missing or invalid internal API key.",
        )

        # Wrong internal key -> 401
        assert_error(
            self,
            self.client.post(path, body, format="json", HTTP_X_INTERNAL_API_KEY="wrong"),
            401,
            "UNAUTHORIZED",
            "Missing or invalid internal API key.",
        )

        # Valid key succeeds without JWT
        ok_resp = self.client.post(
            path,
            body,
            format="json",
            HTTP_X_INTERNAL_API_KEY="phase36-internal-secret-value-at-least-32-chars",
        )
        self.assertEqual(ok_resp.status_code, 200)
        self.assertEqual(ok_resp.json()["data"], {"reserved": True, "idempotent": False})
