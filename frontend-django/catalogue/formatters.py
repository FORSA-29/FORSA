"""Deterministic French presentation formatting for catalogue data.

These helpers are pure: they accept the values produced by
:mod:`catalogue.services` (``Decimal`` prices, ``int`` discounts, aware
``datetime`` values, status strings) and return display-ready strings.

Formatting never depends on the machine's installed locale:

* prices use a space as the thousands separator and a comma for centimes;
* month names are hard-coded in French;
* datetimes are shown in Algeria time (UTC+1, no daylight saving since 1981);
* status labels come from a fixed mapping.

Missing or invalid values render as :data:`EMPTY_VALUE` instead of raising.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

__all__ = [
    'EMPTY_VALUE',
    'UNKNOWN_STATUS_LABEL',
    'format_date',
    'format_datetime',
    'format_discount',
    'format_price',
    'format_status',
]

EMPTY_VALUE = '—'
UNKNOWN_STATUS_LABEL = 'Statut inconnu'

_PRICE_QUANTUM = Decimal('0.01')
_DISCOUNT_QUANTUM = Decimal('1')

# Guard against absurd magnitudes: grouping an unbounded Decimal would build
# an arbitrarily large string. MS2 prices are far below this ceiling.
_MAX_FORMAT_PRICE = Decimal('999999999999.99')

# Algeria has used a fixed UTC+1 offset without daylight saving since 1981.
_DISPLAY_TIMEZONE = timezone(timedelta(hours=1))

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

_STATUS_LABELS = {
    'ACTIVE': 'Disponible',
    'SOLD_OUT': 'Épuisé',
    'EXPIRED': 'Expiré',
}


# ─── Internal coercion helpers ────────────────────────────────────────────────


def _as_decimal(value: Any) -> Decimal | None:
    """Return a finite ``Decimal`` for numeric input, else ``None``."""
    if value is None or isinstance(value, bool):
        return None
    try:
        number = value if isinstance(value, Decimal) else Decimal(str(value).strip())
    except (InvalidOperation, TypeError, ValueError):
        return None
    return number if number.is_finite() else None


def _parse_datetime(value: Any) -> datetime | None:
    """Parse an ISO-8601 string, returning ``None`` for anything malformed."""
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    if raw.endswith(('Z', 'z')):
        raw = f'{raw[:-1]}+00:00'
    try:
        return datetime.fromisoformat(raw)
    except (TypeError, ValueError):
        return None


def _localized(value: datetime) -> datetime:
    """Show aware datetimes in Algeria time; keep naive datetimes as given."""
    if value.tzinfo is None:
        return value
    return value.astimezone(_DISPLAY_TIMEZONE)


def _coerce_date(value: Any) -> date | None:
    if isinstance(value, datetime):
        return _localized(value).date()
    if isinstance(value, date):
        return value
    parsed = _parse_datetime(value)
    return _localized(parsed).date() if parsed is not None else None


def _coerce_datetime(value: Any) -> datetime | None:
    if isinstance(value, datetime):
        return _localized(value)
    if isinstance(value, date):
        return datetime(value.year, value.month, value.day)
    parsed = _parse_datetime(value)
    return _localized(parsed) if parsed is not None else None


def _format_french_date(value: date) -> str:
    return f'{value.day} {_MONTHS_FR[value.month - 1]} {value.year}'


def _format_integral(value: int) -> str:
    return f'{value:,}'.replace(',', ' ')


# ─── Public formatters ────────────────────────────────────────────────────────


def format_price(value: Any) -> str:
    """Format an amount in Algerian dinars, e.g. ``1 250 DA``.

    Centimes are only shown when non-zero (``12,50 DA``). Negative, missing,
    non-finite or implausibly large values return :data:`EMPTY_VALUE`.
    """
    number = _as_decimal(value)
    if number is None or number < 0 or number > _MAX_FORMAT_PRICE:
        return EMPTY_VALUE

    rounded = number.quantize(_PRICE_QUANTUM, rounding=ROUND_HALF_UP)
    integral = int(rounded)
    cents = int((rounded - integral) * 100)
    grouped = _format_integral(integral)

    if cents:
        return f'{grouped},{cents:02d} DA'
    return f'{grouped} DA'


def format_discount(value: Any) -> str:
    """Format a discount percentage, e.g. ``62 %``.

    Values outside 0–100 and non-numeric input return :data:`EMPTY_VALUE`.
    Fractional percentages are rounded half-up.
    """
    number = _as_decimal(value)
    if number is None or number < 0 or number > 100:
        return EMPTY_VALUE

    percent = int(number.quantize(_DISCOUNT_QUANTUM, rounding=ROUND_HALF_UP))
    return f'{percent} %'


def format_date(value: Any) -> str:
    """Format a date in French, e.g. ``20 décembre 2026``.

    Accepts ``date``, ``datetime`` and ISO-8601 strings. Aware datetimes are
    converted to Algeria time before extracting the date.
    """
    result = _coerce_date(value)
    if result is None:
        return EMPTY_VALUE
    return _format_french_date(result)


def format_datetime(value: Any) -> str:
    """Format a datetime in French, e.g. ``20 décembre 2026 à 19:30``.

    Accepts ``datetime``, ``date`` and ISO-8601 strings. Aware datetimes are
    converted to Algeria time; naive datetimes are shown unchanged.
    """
    result = _coerce_datetime(value)
    if result is None:
        return EMPTY_VALUE
    return (
        f'{_format_french_date(result.date())} '
        f'à {result.hour:02d}:{result.minute:02d}'
    )


def format_status(value: Any) -> str:
    """Return the French label for a public offer status.

    ``ACTIVE``, ``SOLD_OUT`` and ``EXPIRED`` map to their labels; any other
    value (including ``None`` and moderation statuses) returns
    :data:`UNKNOWN_STATUS_LABEL`.
    """
    if not isinstance(value, str):
        return UNKNOWN_STATUS_LABEL
    return _STATUS_LABELS.get(value.strip().upper(), UNKNOWN_STATUS_LABEL)
