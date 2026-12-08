"""Normalisation et validation des numéros mobiles algériens."""
from __future__ import annotations

import re

DEMO_PHONE_NUMBERS = {"0697937637", "697937637", "+213697937637"}


def is_demo_phone(phone: str | None) -> bool:
    from django.conf import settings

    if not settings.DEBUG or not phone:
        return False
    digits = re.sub(r"\D", "", phone)
    return digits in {"0697937637", "697937637", "213697937637"}


def normalize_to_e164(raw: str | None) -> str | None:
    if not raw:
        return None
    clean = re.sub(r"[\s.\-()]", "", raw)
    if clean.startswith("00213"):
        clean = "+213" + clean[5:]
    elif clean.startswith("213") and len(clean) == 12:
        clean = "+" + clean
    elif re.fullmatch(r"0[567]\d{8}", clean):
        clean = "+213" + clean[1:]
    elif re.fullmatch(r"[567]\d{8}", clean):
        clean = "+213" + clean
    return clean if is_valid_algerian_e164(clean) else None


def is_valid_algerian_e164(phone: str | None) -> bool:
    return bool(phone and re.fullmatch(r"\+213[567]\d{8}", phone))


def mask_phone(phone: str | None) -> str:
    if not phone:
        return "***"
    return phone[:4] + "*" * max(0, len(phone) - 6) + phone[-2:]
