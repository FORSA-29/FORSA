"""
Value formatting helpers that reproduce JavaScript semantics.

The Node service serialises values through ``JSON.stringify``. Two differences
with Python matter for the public contract:

* ``JSON.stringify(250.0)`` is ``250`` (JavaScript has a single number type),
  while ``json.dumps(250.0)`` is ``250.0``.
* ``Date#toISOString()`` always uses UTC, three fractional digits and a ``Z``
  suffix, while Django/DRF emit ``+00:00`` and six fractional digits by
  default.

These helpers are used by the response presenters so the JSON produced by the
Django service is semantically (and, where it matters, textually) identical to
the Express service.
"""

from __future__ import annotations

import math
import re
from datetime import datetime, timezone
from decimal import Decimal

_JS_NUMBER = re.compile(
    r"^[+-]?(?:Infinity|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$"
)


def js_number(value):
    """Render a Decimal/float like a JavaScript number.

    ``Decimal('250.00')`` -> ``250`` and ``Decimal('250.50')`` -> ``250.5``.
    """
    if value is None:
        return None
    if isinstance(value, Decimal):
        if value == value.to_integral_value():
            return int(value)
        return float(value)
    if isinstance(value, float) and math.isfinite(value) and value.is_integer():
        return int(value)
    return value


def iso_z(value: datetime | None) -> str | None:
    """Format a datetime like JavaScript's ``Date#toISOString()``."""
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    value = value.astimezone(timezone.utc)
    # PostgreSQL stores timestamp(3); trim any in-memory microseconds as well.
    value = value.replace(microsecond=(value.microsecond // 1000) * 1000)
    return value.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def parse_js_number(raw) -> float | None:
    """Mimic ``Number(value)`` for a query-string value.

    Returns ``None`` when the parameter is absent (or the empty string, which
    the Node controller treats as absent). Raises ``ValueError`` for values
    JavaScript would turn into ``NaN``.
    """
    if raw is None:
        return None
    text = str(raw)
    if text == "":
        return None

    stripped = text.strip()
    if stripped == "":
        # Number("   ") === 0 in JavaScript.
        return 0.0
    if not _JS_NUMBER.match(stripped):
        raise ValueError(stripped)
    return float(stripped)


def calc_discount(original, discounted) -> int:
    """``Math.round((1 - discounted / original) * 100)``.

    Python's ``round`` uses banker's rounding, JavaScript rounds .5 upwards,
    hence the explicit ``floor(x + 0.5)``.
    """
    value = (1 - float(discounted) / float(original)) * 100
    return math.floor(value + 0.5)
