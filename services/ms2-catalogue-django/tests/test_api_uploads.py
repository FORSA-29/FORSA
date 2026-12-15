"""POST /api/offers/{id}/photos, /date-photo and GET /media/{path} tests."""

from __future__ import annotations

import io
import tempfile
from pathlib import Path

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings
from PIL import Image
from rest_framework.test import APITestCase

from catalogue.models import OfferPhoto

from .api_helpers import (
    OTHER_MERCHANT_ID,
    OTHER_SHOP_ID,
    assert_error,
    make_category,
    make_offer,
    make_shop,
    merchant_claims,
)


def make_image_upload(
    name: str = "photo.png",
    *,
    fmt: str = "PNG",
    size: tuple[int, int] = (200, 100),
    mode: str = "RGBA",
    content_type: str = "image/png",
) -> SimpleUploadedFile:
    buffer = io.BytesIO()
    image = Image.new(mode, size, color=(20, 120, 80))
    image.save(buffer, format=fmt)
    return SimpleUploadedFile(name, buffer.getvalue(), content_type=content_type)


class PhotoUploadAndMediaTests(APITestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmpdir.cleanup)
        self.media_root = Path(self._tmpdir.name)
        override = override_settings(MEDIA_ROOT=self.media_root)
        override.enable()
        self.addCleanup(override.disable)

        self.category = make_category()
        self.shop = make_shop()
        self.claims = merchant_claims()
        self.offer = make_offer(self.shop, self.category, status="DRAFT")
        self.photos_url = f"/api/offers/{self.offer.id}/photos"
        self.date_photo_url = f"/api/offers/{self.offer.id}/date-photo"

    def test_upload_photos_compresses_resizes_and_orders_primary_first(self):
        self.client.force_authenticate(user=self.claims)
        wide = make_image_upload(
            "wide.png", fmt="PNG", size=(1600, 800), mode="RGBA", content_type="image/png"
        )
        small = make_image_upload(
            "small.jpg", fmt="JPEG", size=(400, 300), mode="RGB", content_type="image/jpeg"
        )

        res1 = self.client.post(
            self.photos_url, {"photos": [wide, small]}, format="multipart"
        )
        self.assertEqual(res1.status_code, 201, res1.content)
        data1 = res1.json()["data"]
        self.assertEqual(len(data1), 2)
        self.assertEqual([p["sortOrder"] for p in data1], [0, 1])

        saved_files = sorted(p.name for p in self.media_root.iterdir())
        self.assertEqual(len(saved_files), 2)
        self.assertTrue(all(name.startswith("compressed_") for name in saved_files))

        # Verify wide image resized to 1200px wide, JPEG encoded, small not enlarged
        stored = list(OfferPhoto.objects.filter(offer=self.offer).order_by("sort_order"))
        self.assertEqual(stored[0].mime_type, "image/jpeg")
        with Image.open(self.media_root / stored[0].filename) as img1:
            self.assertEqual(img1.format, "JPEG")
            self.assertEqual(img1.size, (1200, 600))
        with Image.open(self.media_root / stored[1].filename) as img2:
            self.assertEqual(img2.format, "JPEG")
            self.assertEqual(img2.size, (400, 300))

        # Second batch continues sortOrder sequentially (2, 3)
        webp = make_image_upload(
            "extra.webp", fmt="WEBP", size=(300, 300), mode="RGB", content_type="image/webp"
        )
        res2 = self.client.post(self.photos_url, {"photos": [webp]}, format="multipart")
        self.assertEqual(res2.status_code, 201, res2.content)
        self.assertEqual(res2.json()["data"][0]["sortOrder"], 2)

    def test_upload_photos_validation_limits_and_cleanup_on_failure(self):
        assert_error(self, self.client.post(self.photos_url), 401, "UNAUTHORIZED")

        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.client.post(self.photos_url, {}, format="multipart"),
            400,
            "BAD_REQUEST",
            "No files uploaded.",
        )

        # Invalid MIME rejected with 500 (Multer parity)
        bad_mime = SimpleUploadedFile("doc.txt", b"hello", content_type="text/plain")
        assert_error(
            self,
            self.client.post(self.photos_url, {"photos": [bad_mime]}, format="multipart"),
            500,
            "INTERNAL_ERROR",
        )

        # Oversized file rejected with 500 (Multer parity)
        with override_settings(MAX_FILE_SIZE_MB=0):
            oversized = make_image_upload("big.jpg", fmt="JPEG", mode="RGB", content_type="image/jpeg")
            assert_error(
                self,
                self.client.post(self.photos_url, {"photos": [oversized]}, format="multipart"),
                500,
                "INTERNAL_ERROR",
            )

        # >5 files in one upload -> 500 (Multer files: 5 limit)
        six = [
            make_image_upload(f"p{i}.jpg", fmt="JPEG", mode="RGB", content_type="image/jpeg")
            for i in range(6)
        ]
        assert_error(
            self,
            self.client.post(self.photos_url, {"photos": six}, format="multipart"),
            500,
            "INTERNAL_ERROR",
        )

        # Spoofed MIME with non-image bytes -> 400
        corrupt = SimpleUploadedFile("fake.jpg", b"not-an-image", content_type="image/jpeg")
        assert_error(
            self,
            self.client.post(self.photos_url, {"photos": [corrupt]}, format="multipart"),
            400,
            "BAD_REQUEST",
            "File 'fake.jpg' is not a valid JPEG, PNG, or WebP image.",
        )

        # Failed DB-phase checks (403, 404, wrong status) must clean up temp compressed files
        self.client.force_authenticate(
            user=merchant_claims(sub=OTHER_MERCHANT_ID, shop_id=OTHER_SHOP_ID)
        )
        valid = make_image_upload("valid.jpg", fmt="JPEG", mode="RGB", content_type="image/jpeg")
        assert_error(
            self,
            self.client.post(self.photos_url, {"photos": [valid]}, format="multipart"),
            403,
            "FORBIDDEN",
            "You do not own this offer.",
        )
        self.assertEqual(list(self.media_root.iterdir()), [])

        self.client.force_authenticate(user=self.claims)
        valid2 = make_image_upload("valid2.jpg", fmt="JPEG", mode="RGB", content_type="image/jpeg")
        assert_error(
            self,
            self.client.post("/api/offers/missing-id/photos", {"photos": [valid2]}, format="multipart"),
            404,
            "NOT_FOUND",
        )
        self.assertEqual(list(self.media_root.iterdir()), [])

        # Exceeding 5 photos total returns 400
        four = [
            make_image_upload(f"ok{i}.jpg", fmt="JPEG", mode="RGB", content_type="image/jpeg")
            for i in range(4)
        ]
        self.assertEqual(
            self.client.post(self.photos_url, {"photos": four}, format="multipart").status_code,
            201,
        )
        two_more = [
            make_image_upload(f"ex{i}.jpg", fmt="JPEG", mode="RGB", content_type="image/jpeg")
            for i in range(2)
        ]
        assert_error(
            self,
            self.client.post(self.photos_url, {"photos": two_more}, format="multipart"),
            400,
            "BAD_REQUEST",
            "Maximum 5 product photos allowed per offer. This offer already has 4 photo(s).",
        )

    def test_date_photo_upload_and_guards(self):
        assert_error(self, self.client.post(self.date_photo_url), 401, "UNAUTHORIZED")

        self.client.force_authenticate(user=self.claims)
        assert_error(
            self,
            self.client.post(self.date_photo_url, {}, format="multipart"),
            400,
            "BAD_REQUEST",
            "No photo uploaded.",
        )

        corrupt = SimpleUploadedFile("bad.png", b"corrupt", content_type="image/png")
        assert_error(
            self,
            self.client.post(self.date_photo_url, {"photo": corrupt}, format="multipart"),
            400,
            "BAD_REQUEST",
            "Uploaded file is not a valid image.",
        )

        self.offer.status = "ACTIVE"
        self.offer.save()
        valid_active = make_image_upload("date.jpg", fmt="JPEG", mode="RGB", content_type="image/jpeg")
        assert_error(
            self,
            self.client.post(self.date_photo_url, {"photo": valid_active}, format="multipart"),
            400,
            "BAD_REQUEST",
            "Cannot upload date photo for offer with status 'ACTIVE'.",
        )

        # Success on REJECTED offer as well as DRAFT
        self.offer.status = "REJECTED"
        self.offer.save()
        valid = make_image_upload("label.png", fmt="PNG", size=(1500, 500), mode="RGBA", content_type="image/png")
        res = self.client.post(self.date_photo_url, {"photo": valid}, format="multipart")
        self.assertEqual(res.status_code, 200, res.content)
        body = res.json()
        self.assertEqual(set(body), {"data"})
        self.assertIn("/media/compressed_date_", body["data"]["datePhotoUrl"])
        self.offer.refresh_from_db()
        self.assertEqual(self.offer.date_photo_url, body["data"]["datePhotoUrl"])


class MediaServeTests(SimpleTestCase):
    def setUp(self):
        self._tmpdir = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmpdir.cleanup)
        self.media_root = Path(self._tmpdir.name)
        override = override_settings(MEDIA_ROOT=self.media_root)
        override.enable()
        self.addCleanup(override.disable)

    def test_serves_uploaded_file_with_corp_header_and_404_when_missing(self):
        sample = self.media_root / "compressed_sample.jpg"
        Image.new("RGB", (60, 40), color=(10, 80, 50)).save(sample, format="JPEG")

        media_res = self.client.get("/media/compressed_sample.jpg")
        self.assertEqual(media_res.status_code, 200)
        self.assertEqual(media_res["Cross-Origin-Resource-Policy"], "cross-origin")
        body_bytes = b"".join(media_res.streaming_content)
        media_res.close()
        self.assertGreater(len(body_bytes), 0)

        missing_res = self.client.get("/media/non-existent.jpg")
        self.assertEqual(missing_res.status_code, 404)
        self.assertEqual(missing_res.json()["error"]["code"], "NOT_FOUND")
