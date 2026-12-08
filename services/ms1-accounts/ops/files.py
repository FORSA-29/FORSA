"""Validation des fichiers par magic bytes (documents et avatars)."""
from __future__ import annotations

MAX_DOCUMENT_FILE_SIZE = 5 * 1024 * 1024
MAX_AVATAR_FILE_SIZE = 2 * 1024 * 1024
ALLOWED_DOCUMENT_MIMES = {"application/pdf", "image/jpeg", "image/png"}
ALLOWED_AVATAR_MIMES = {"image/jpeg", "image/png", "image/webp"}


def detect_magic_bytes(data: bytes) -> str | None:
    if not data or len(data) < 4:
        return None
    if data[:4] == b"%PDF":
        return "application/pdf"
    if len(data) >= 8 and data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    return None


def validate_document(data: bytes) -> tuple[bool, str | None, str | None]:
    if len(data) > MAX_DOCUMENT_FILE_SIZE:
        return False, None, "La taille du fichier dépasse la limite autorisée de 5 Mo."
    detected = detect_magic_bytes(data)
    if detected not in ALLOWED_DOCUMENT_MIMES:
        return False, None, (
            "Type de fichier non autorisé. Seuls les fichiers PDF, JPG et PNG "
            "authentiques sont acceptés."
        )
    return True, detected, None


def has_image_signature(data: bytes, mime: str) -> bool:
    if mime not in ALLOWED_AVATAR_MIMES:
        return False
    if mime == "image/jpeg":
        return data[:3] == b"\xff\xd8\xff"
    if mime == "image/png":
        return data[:8] == b"\x89PNG\r\n\x1a\n"
    if mime == "image/webp":
        return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    return False
