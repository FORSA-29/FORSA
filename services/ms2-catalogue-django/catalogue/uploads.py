"""
Photo uploads — multipart handling, validation, JPEG compression and the
OfferPhoto/date-photo database writes.

The Node service used Multer + Sharp.  This module uses Django's
``UploadedFile`` + Pillow and keeps the same observable behaviour:

* only ``image/jpeg``, ``image/png`` and ``image/webp`` are accepted;
* files larger than ``MAX_FILE_SIZE_MB`` are rejected;
* images are resized to at most 1200 px wide (never enlarged) and re-encoded
  as JPEG quality 85;
* product photos are stored as ``compressed_<uuid><ext>``, date photos as
  ``compressed_date_<uuid><ext>``;
* at most 5 product photos per offer (existing + new);
* responses expose ``{id, url, sortOrder}`` / ``{datePhotoUrl}``.
"""

from __future__ import annotations

import os
import uuid
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.db.models import Max
from PIL import Image, ImageOps, UnidentifiedImageError

from common.auth import MS1Claims
from common.errors import ApiError

from .models import Offer, OfferPhoto, OfferStatus, StoredMedia
from .presenters import public_media_url
from .services import is_offer_owned_by_merchant

ALLOWED_MIME_TYPES = ("image/jpeg", "image/png", "image/webp")
ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_PRODUCT_PHOTOS = 5

_INVALID_FILES_MESSAGE = (
    "Invalid file type. Allowed types: image/jpeg, image/png, image/webp"
)
_INTERNAL_MESSAGE = "Internal server error"


class InvalidImage(Exception):
    """Raised when the bytes are not a decodable allowed image."""


def _extension(filename: str) -> str:
    return Path(filename or "").suffix.lower()


def _validate_declared(upload) -> None:
    """Mirror Multer's fileFilter/limits (Node answered these with a 500)."""
    if upload.content_type not in ALLOWED_MIME_TYPES:
        raise ApiError(_INVALID_FILES_MESSAGE, code="INTERNAL_ERROR", status=500)

    max_bytes = settings.MAX_FILE_SIZE_MB * 1024 * 1024
    if upload.size > max_bytes:
        raise ApiError(_INTERNAL_MESSAGE, code="INTERNAL_ERROR", status=500)


def _inspect(upload) -> None:
    upload.seek(0)
    try:
        with Image.open(upload.file) as image:
            image.load()
            if image.format not in ALLOWED_IMAGE_FORMATS:
                raise InvalidImage
    except (UnidentifiedImageError, OSError):
        raise InvalidImage
    finally:
        upload.seek(0)


def _compress(upload, *, prefix: str) -> tuple[str, str, int]:
    upload.seek(0)
    try:
        image = Image.open(upload.file)
        image.load()
    except (UnidentifiedImageError, OSError):
        raise InvalidImage
    finally:
        upload.seek(0)

    image = ImageOps.exif_transpose(image)
    if image.mode != "RGB":
        image = image.convert("RGB")

    width, height = image.size
    if width > 1200:
        new_height = max(1, round(height * 1200 / width))
        image = image.resize((1200, new_height), Image.Resampling.LANCZOS)

    filename = f"{prefix}{uuid.uuid4()}{_extension(upload.name)}"
    upload_dir = Path(settings.MEDIA_ROOT)
    upload_dir.mkdir(parents=True, exist_ok=True)
    output_path = upload_dir / filename

    image.save(output_path, format="JPEG", quality=85)
    return filename, str(output_path), os.path.getsize(output_path)


def _cleanup(paths: list[str]) -> None:
    for path in paths:
        try:
            os.remove(path)
        except OSError:
            pass


def _media_url(filename: str) -> str:
    return public_media_url(f"{settings.MEDIA_BASE_URL.rstrip('/')}/{filename}")


def _persist_stored_media(filename: str, path: str) -> None:
    try:
        raw = Path(path).read_bytes()
    except OSError:
        return
    StoredMedia.objects.update_or_create(
        filename=filename,
        defaults={"mime_type": "image/jpeg", "content": raw},
    )


def add_offer_photos(claims: MS1Claims, offer_id: str, uploads: list) -> list[dict]:
    if not uploads:
        raise ApiError("No files uploaded.", code="BAD_REQUEST", status=400)
    if len(uploads) > MAX_PRODUCT_PHOTOS:
        # Multer's `files: 5` limit was a middleware error -> Express 500.
        raise ApiError(_INTERNAL_MESSAGE, code="INTERNAL_ERROR", status=500)

    for upload in uploads:
        _validate_declared(upload)

    # Validate every file before writing anything, like the Node controller.
    for upload in uploads:
        try:
            _inspect(upload)
        except InvalidImage:
            raise ApiError(
                f"File '{upload.name}' is not a valid JPEG, PNG, or WebP image.",
                code="BAD_REQUEST",
                status=400,
            )

    compressed: list[tuple[str, str, int]] = []
    try:
        for upload in uploads:
            try:
                compressed.append(_compress(upload, prefix="compressed_"))
            except InvalidImage:
                raise ApiError(
                    f"File '{upload.name}' could not be processed as an image.",
                    code="BAD_REQUEST",
                    status=400,
                )

        with transaction.atomic():
            offer = (
                Offer.objects.select_for_update().filter(pk=offer_id).first()
            )
            if not offer:
                raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
            if not is_offer_owned_by_merchant(offer, claims):
                raise ApiError(
                    "You do not own this offer.", code="FORBIDDEN", status=403
                )
            if offer.status not in {
                OfferStatus.DRAFT,
                OfferStatus.REJECTED,
            }:
                raise ApiError(
                    f"Cannot upload photos for an offer with status "
                    f"'{offer.status}'.",
                    code="BAD_REQUEST",
                    status=400,
                )

            existing_count = OfferPhoto.objects.filter(offer_id=offer_id).count()
            if existing_count + len(compressed) > MAX_PRODUCT_PHOTOS:
                raise ApiError(
                    "Maximum 5 product photos allowed per offer. This offer "
                    f"already has {existing_count} photo(s).",
                    code="BAD_REQUEST",
                    status=400,
                )

            max_sort = OfferPhoto.objects.filter(
                offer_id=offer_id
            ).aggregate(value=Max("sort_order"))["value"]
            base_sort_order = (max_sort if max_sort is not None else -1) + 1

            created = []
            for index, (filename, path, size) in enumerate(compressed):
                _persist_stored_media(filename, path)
                photo = OfferPhoto.objects.create(
                    offer_id=offer_id,
                    url=_media_url(filename),
                    filename=filename,
                    size_bytes=size,
                    mime_type="image/jpeg",
                    sort_order=base_sort_order + index,
                )
                created.append(
                    {
                        "id": photo.id,
                        "url": public_media_url(photo.url),
                        "sortOrder": photo.sort_order,
                    }
                )
    except Exception:
        _cleanup([item[1] for item in compressed])
        raise

    return created


def set_date_photo(claims: MS1Claims, offer_id: str, upload) -> dict:
    if upload is None:
        raise ApiError("No photo uploaded.", code="BAD_REQUEST", status=400)

    _validate_declared(upload)

    offer = Offer.objects.filter(pk=offer_id).first()
    if not offer:
        raise ApiError("Offer not found.", code="NOT_FOUND", status=404)
    if not is_offer_owned_by_merchant(offer, claims):
        raise ApiError(
            "You do not own this offer.", code="FORBIDDEN", status=403
        )
    if offer.status not in {OfferStatus.DRAFT, OfferStatus.REJECTED}:
        raise ApiError(
            f"Cannot upload date photo for offer with status "
            f"'{offer.status}'.",
            code="BAD_REQUEST",
            status=400,
        )

    try:
        _inspect(upload)
    except InvalidImage:
        raise ApiError(
            "Uploaded file is not a valid image.",
            code="BAD_REQUEST",
            status=400,
        )

    try:
        filename, path, _size = _compress(upload, prefix="compressed_date_")
    except InvalidImage:
        raise ApiError(
            "Uploaded file is not a valid image.",
            code="BAD_REQUEST",
            status=400,
        )

    try:
        with transaction.atomic():
            _persist_stored_media(filename, path)
            offer.date_photo_url = _media_url(filename)
            offer.save()
    except Exception:
        _cleanup([path])
        raise

    return {"datePhotoUrl": public_media_url(offer.date_photo_url)}
