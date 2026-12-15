"""Deterministic French presentation formatters for MS4 Trust & Moderation data."""

from __future__ import annotations

import math
from datetime import date, datetime, timezone as dt_timezone
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any
from zoneinfo import ZoneInfo

from django.utils import timezone
from django.utils.dateparse import parse_date, parse_datetime

EMPTY_VALUE = '—'

_ALGIERS_TZ = ZoneInfo('Africa/Algiers')

_MONTHS_FR = (
    'janvier',
    'février',
    'mars',
    'avril',
    'mai',
    'juin',
    'juillet',
    'août',
    'septembre',
    'octobre',
    'novembre',
    'décembre',
)

VERIFICATION_STATUS_LABELS = {
    'PENDING': 'En attente',
    'APPROVED': 'Approuvée',
    'REJECTED': 'Rejetée',
    'SUSPENDED': 'Suspendue',
}

REPORT_REASON_LABELS = {
    'EXPIRED_PRODUCT': 'Produit périmé / DLC dépassée',
    'SPOILED_FOOD': 'Aliment avarié ou impropre',
    'SHOP_CLOSED': 'Boutique fermée durant le retrait',
    'WRONG_QUANTITY': 'Quantité ou contenu non conforme',
    'HYGIENE_ISSUE': "Problème d'hygiène constaté",
    'MISLEADING_OFFER': 'Offre trompeuse',
    'OTHER': 'Autre anomalie',
}

REPORT_STATUS_LABELS = {
    'OPEN': 'Ouvert',
    'RESOLVED': 'Résolu',
    'DISMISSED': 'Classé sans suite',
    'ARCHIVED': 'Archivé',
}

DATE_CHECK_RESULT_LABELS = {
    'PENDING': 'En attente',
    'MATCH': 'Date conforme',
    'MISMATCH': 'Date non conforme',
    'UNCERTAIN': 'Lecture incertaine',
    'EXPIRED_DATE': 'Date expirée',
}

DATE_CHECK_STATUS_LABELS = {
    'PENDING': 'En attente',
    'AUTO_DECIDED': 'Décision automatique',
    'MANUAL_REVIEW': 'Contrôle manuel requis',
    'APPROVED': 'Approuvé',
    'REJECTED': 'Rejeté',
}

SANCTION_TYPE_LABELS = {
    'MERCHANT_SUSPENSION': 'Suspension boutique',
    'ACCOUNT_SUSPENSION': 'Suspension compte',
    'REACTIVATION': 'Réactivation',
}


def _lookup_enum_label(mapping: dict[str, str], value: Any) -> str:
    if not isinstance(value, str):
        return EMPTY_VALUE
    key = value.strip().upper()
    if not key:
        return EMPTY_VALUE
    return mapping.get(key, key)


def format_verification_status(value: Any) -> str:
    """Return French label for ``VerificationStatus``."""
    return _lookup_enum_label(VERIFICATION_STATUS_LABELS, value)


def format_report_reason(value: Any) -> str:
    """Return French label for ``ReportReason``."""
    return _lookup_enum_label(REPORT_REASON_LABELS, value)


def format_report_status(value: Any) -> str:
    """Return French label for ``ReportStatus``."""
    return _lookup_enum_label(REPORT_STATUS_LABELS, value)


def format_date_check_result(value: Any) -> str:
    """Return French label for ``DateCheckResult``."""
    return _lookup_enum_label(DATE_CHECK_RESULT_LABELS, value)


def format_date_check_status(value: Any) -> str:
    """Return French label for ``DateCheckStatus``."""
    return _lookup_enum_label(DATE_CHECK_STATUS_LABELS, value)


def format_sanction_type(value: Any) -> str:
    """Return French label for ``SanctionType``."""
    return _lookup_enum_label(SANCTION_TYPE_LABELS, value)


def _to_algiers_datetime(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, date):
        return datetime(value.year, value.month, value.day, tzinfo=_ALGIERS_TZ)
    elif isinstance(value, str):
        raw = value.strip()
        if not raw:
            return None
        dt = parse_datetime(raw)
        if dt is None:
            parsed_date = parse_date(raw)
            if parsed_date is None:
                return None
            return datetime(
                parsed_date.year,
                parsed_date.month,
                parsed_date.day,
                tzinfo=_ALGIERS_TZ,
            )
    else:
        return None

    if timezone.is_naive(dt):
        dt = timezone.make_aware(dt, dt_timezone.utc)
    return timezone.localtime(dt, _ALGIERS_TZ)


def format_datetime_algiers(value: Any) -> str:
    """Format a datetime/ISO string in French using ``Africa/Algiers`` time."""
    dt = _to_algiers_datetime(value)
    if dt is None:
        return EMPTY_VALUE
    month = _MONTHS_FR[dt.month - 1]
    return f'{dt.day} {month} {dt.year} à {dt.hour:02d}:{dt.minute:02d}'


def format_date_algiers(value: Any) -> str:
    """Format a date or datetime in French using ``Africa/Algiers`` time."""
    if isinstance(value, str) and value.strip() and 'T' not in value and ' ' not in value:
        parsed_date = parse_date(value.strip())
        if parsed_date is None:
            return EMPTY_VALUE
        return f'{parsed_date.day} {_MONTHS_FR[parsed_date.month - 1]} {parsed_date.year}'

    dt = _to_algiers_datetime(value)
    if dt is None:
        return EMPTY_VALUE
    return f'{dt.day} {_MONTHS_FR[dt.month - 1]} {dt.year}'


def format_rating(value: Any, *, include_scale: bool = True) -> str:
    """Format a shop or review rating (0–5) in French decimal style."""
    if value is None or isinstance(value, bool):
        return EMPTY_VALUE
    try:
        num = value if isinstance(value, Decimal) else Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        return EMPTY_VALUE
    if not num.is_finite() or num < 0 or num > 5:
        return EMPTY_VALUE

    rounded = num.quantize(Decimal('0.1'), rounding=ROUND_HALF_UP)
    formatted = str(rounded).replace('.', ',')
    return f'{formatted} / 5' if include_scale else formatted


def format_confidence(value: Any) -> str:
    """Format an OCR confidence score in ``0..1`` as a French percentage."""
    if value is None or isinstance(value, bool):
        return EMPTY_VALUE
    try:
        num = float(value)
    except (TypeError, ValueError):
        return EMPTY_VALUE
    if not math.isfinite(num) or num < 0 or num > 1:
        return EMPTY_VALUE
    percent = round(num * 100)
    return f'{percent} %'
