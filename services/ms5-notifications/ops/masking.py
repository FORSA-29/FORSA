"""Utilitaires de masquage PII pour les journaux MS5."""
from __future__ import annotations


def mask_phone(phone: str | None) -> str:
    if not phone or len(phone) < 6:
        return "****"
    return f"{phone[:4]}{'*' * (len(phone) - 6)}{phone[-2:]}"


def mask_email(email: str | None) -> str:
    if not email or "@" not in email:
        return "***"
    local, domain = email.split("@", 1)
    prefix = local[0] if local else "*"
    return f"{prefix}***@{domain}"
