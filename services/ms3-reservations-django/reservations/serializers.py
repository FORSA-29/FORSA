"""
Request validation for the FORSA services (strict-field primitives shared with MS2).

The Express service used Zod.  These serializers reproduce the same accepted
input types and the same business-relevant constraints, while keeping the
``{issues: {formErrors, fieldErrors}}`` error shape (see
``common.validation``).

Strict fields are deliberate: Zod's ``z.number()`` / ``z.boolean()`` reject
numeric strings, whereas DRF's defaults coerce them.  Coercion would silently
accept requests the Node service rejected, so the strict variants below are
used instead.
"""

from __future__ import annotations

import math
import re
from datetime import datetime
from decimal import Decimal, InvalidOperation

from rest_framework import serializers

PRODUCT_TYPES = ("PACKAGED", "FRESH")

_UUID_RE = re.compile(
    r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-"
    r"[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$"
)
_DATETIME_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$"
)


def js_type_name(value) -> str:
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, (int, float, Decimal)):
        return "number"
    if isinstance(value, str):
        return "string"
    if isinstance(value, (list, tuple)):
        return "array"
    return "object"


class StrictCharField(serializers.CharField):
    default_error_messages = {
        "required": "Required",
        "null": "Expected string, received null",
        "invalid": "Expected string, received {received}",
        "blank": "String must contain at least {min_length} character(s)",
        "min_length": "String must contain at least {min_length} character(s)",
        "max_length": "String must contain at most {max_length} character(s)",
    }

    def __init__(self, **kwargs):
        # Zod does not trim: "  ab  " has length 6.
        kwargs.setdefault("trim_whitespace", False)
        kwargs.setdefault("allow_blank", True)
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        if not isinstance(data, str):
            self.fail("invalid", received=js_type_name(data))
        return data


class StrictUUIDField(StrictCharField):
    default_error_messages = {
        **StrictCharField.default_error_messages,
        "invalid": "Invalid uuid",
        "invalid_type": "Expected string, received {received}",
    }

    def to_internal_value(self, data):
        if not isinstance(data, str):
            self.fail("invalid_type", received=js_type_name(data))
        if not _UUID_RE.match(data):
            self.fail("invalid")
        return data


class StrictDateTimeField(StrictCharField):
    default_error_messages = {
        **StrictCharField.default_error_messages,
        "invalid": "Invalid datetime",
        "invalid_type": "Expected string, received {received}",
    }

    def to_internal_value(self, data):
        if not isinstance(data, str):
            self.fail("invalid_type", received=js_type_name(data))
        if not _DATETIME_RE.match(data):
            self.fail("invalid")
        try:
            return datetime.fromisoformat(data.replace("Z", "+00:00"))
        except ValueError:
            self.fail("invalid")


class StrictBooleanField(serializers.Field):
    default_error_messages = {
        "required": "Required",
        "null": "Expected boolean, received null",
        "invalid": "Expected boolean, received {received}",
    }

    def to_internal_value(self, data):
        if not isinstance(data, bool):
            self.fail("invalid", received=js_type_name(data))
        return data

    def to_representation(self, value):  # pragma: no cover - input-only field
        return bool(value)


class StrictNumberField(serializers.Field):
    """``z.number()`` / ``z.number().int()`` with the subset of checks we use."""

    default_error_messages = {
        "required": "Required",
        "null": "Expected number, received null",
        "invalid": "Expected number, received {received}",
        "not_integer": "Expected integer, received float",
        "positive": "Number must be greater than 0",
        "min": "Number must be greater than or equal to {min_value}",
    }

    def __init__(
        self,
        *,
        integer: bool = False,
        decimal: bool = False,
        positive: bool = False,
        min_value=None,
        **kwargs,
    ):
        self.integer = integer
        self.decimal = decimal
        self.positive = positive
        self.min_value = min_value
        super().__init__(**kwargs)

    def to_internal_value(self, data):
        if isinstance(data, bool) or not isinstance(data, (int, float)):
            self.fail("invalid", received=js_type_name(data))
        if isinstance(data, float) and not math.isfinite(data):
            self.fail(
                "invalid",
                received="nan" if math.isnan(data) else "infinity",
            )

        if self.integer:
            if isinstance(data, float) and not data.is_integer():
                self.fail("not_integer")
            value = int(data)
        else:
            try:
                value = Decimal(str(data)) if self.decimal else data
            except InvalidOperation:
                self.fail("invalid", received=js_type_name(data))

        if self.positive and value <= 0:
            self.fail("positive")
        if self.min_value is not None and value < self.min_value:
            self.fail("min", min_value=self.min_value)

        return value

    def to_representation(self, value):  # pragma: no cover - input-only field
        return value


class StrictChoiceField(serializers.ChoiceField):
    default_error_messages = {
        "required": "Required",
        "null": "Expected a valid enum value, received null",
        "invalid_choice": "Invalid enum value. Expected {expected}, received {input}",
        "invalid_type": "Expected {expected}, received {received}",
    }

    def to_internal_value(self, data):
        expected = " | ".join(f"'{choice}'" for choice in self.choices)
        if not isinstance(data, str):
            self.fail("invalid_type", expected=expected, received=js_type_name(data))
        if data not in self.choice_strings_to_values:
            self.fail("invalid_choice", expected=expected, input=data)
        return self.choice_strings_to_values[data]




class LooseIdField(StrictCharField):
    """shopId/offerId are permissive in Node (demo ids like off-bakery-01)."""

    def __init__(self, **kwargs):
        kwargs.setdefault("min_length", 1)
        kwargs.setdefault("max_length", 100)
        super().__init__(**kwargs)


_UNIT_PRICE_RE = re.compile(r"^\d+(\.\d{1,2})?$")


class UnitPriceField(serializers.Field):
    """Accepts a decimal string ("450.00") or a non-negative number."""

    default_error_messages = {
        "required": "Required",
        "invalid": "unitPrice must be a decimal string",
    }

    def to_internal_value(self, data):
        if isinstance(data, bool):
            self.fail("invalid")
        if isinstance(data, str):
            if not _UNIT_PRICE_RE.match(data):
                self.fail("invalid")
            return data
        if isinstance(data, (int, float)):
            try:
                value = Decimal(str(data))
            except InvalidOperation:
                self.fail("invalid")
            if value < 0:
                self.fail("invalid")
            return format(value.normalize(), "f") if value == value.to_integral_value() else str(value)
        self.fail("invalid")

    def to_representation(self, value):  # pragma: no cover - input-only
        return value


class CreateReservationSerializer(serializers.Serializer):
    """POST /api/reservations - mirrors Node CreateReservationSchema."""

    shopId = LooseIdField()
    offerId = LooseIdField()
    quantity = StrictNumberField(integer=True, positive=True)
    unitPrice = UnitPriceField()


class RefuseReservationSerializer(serializers.Serializer):
    reason = StrictCharField(required=False, allow_blank=False, max_length=255)


class PickupByCodeSerializer(serializers.Serializer):
    """POST /api/reservations/pickup - accepts code or pickupCode."""

    code = StrictCharField(required=False, allow_blank=False)
    pickupCode = StrictCharField(required=False, allow_blank=False)

    def validate(self, attrs):
        if not attrs.get("code") and not attrs.get("pickupCode"):
            raise serializers.ValidationError({"pickupCode": ["pickupCode required"]})
        return attrs
