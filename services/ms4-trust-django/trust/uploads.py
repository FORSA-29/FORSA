"""Report evidence uploads — Node ``upload.middleware.ts`` parity.

Magic-byte validation (JPEG/PNG/WEBP), safe generated filename, 5 MB limit
enforced by the view before persisting (files are validated in memory first,
written only after body + eligibility checks pass).
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path

from django.conf import settings

from common.errors import ApiError

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}
ALLOWED_MIMETYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/jpg",
}
MAX_EVIDENCE_BYTES = 5 * 1024 * 1024


def detect_validated_image_extension(buffer: bytes) -> str | None:
    """Validate image magic bytes and return the trusted canonical extension."""
    if not buffer or len(buffer) < 12:
        return None

    # JPEG: FF D8 FF
    if buffer[0:3] == b"\xff\xd8\xff":
        return "jpg"
    # PNG: 89 50 4E 47 0D 0A 1A 0A
    if buffer[0:8] == b"\x89PNG\r\n\x1a\n":
        return "png"
    # WEBP: RIFF....WEBP
    if buffer[0:4] == b"RIFF" and buffer[8:12] == b"WEBP":
        return "webp"
    return None


def validate_upload_metadata(filename: str | None, content_type: str | None) -> None:
    ext = Path(filename or "").suffix.lower()
    if ext not in ALLOWED_EXTENSIONS or (content_type or "") not in ALLOWED_MIMETYPES:
        raise ApiError(
            "Format de preuve non supporté (JPG, JPEG, PNG ou WEBP requis).",
            code="BAD_REQUEST",
            status=400,
        )


def persist_validated_evidence(buffer: bytes) -> tuple[str, Path]:
    validated_ext = detect_validated_image_extension(buffer)
    if not validated_ext:
        raise ApiError(
            "Le contenu du fichier ne correspond pas à une image valide (JPG, PNG, WEBP).",
            code="BAD_REQUEST",
            status=400,
        )

    upload_dir = Path(getattr(settings, "UPLOAD_DIR", Path("uploads") / "reports"))
    upload_dir.mkdir(parents=True, exist_ok=True)
    filename = f"report-{uuid.uuid4()}.{validated_ext}"
    file_path = upload_dir / filename
    file_path.write_bytes(buffer)
    return filename, file_path


def safe_evidence_path(filename: str) -> Path:
    """Resolve ``filename`` inside UPLOAD_DIR (path-traversal safe)."""
    upload_dir = Path(getattr(settings, "UPLOAD_DIR", Path("uploads") / "reports")).resolve()
    safe_name = Path(filename).name
    file_path = (upload_dir / safe_name).resolve()
    if upload_dir not in file_path.parents or not file_path.exists():
        raise ApiError("Preuve introuvable.", code="NOT_FOUND", status=404)
    return file_path
