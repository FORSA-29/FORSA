"""Convert DRF serializer errors into the Zod ``flatten()`` shape.

The Express controllers returned::

    {"error": {
        "code": "BAD_REQUEST",
        "message": "Validation failed",
        "details": {"issues": {"formErrors": [...], "fieldErrors": {...}}}
    }}

DRF uses a different representation.  This module keeps the serializers (the
teaching goal of Phase 3.3) while preserving the JSON shape the frontend
already handles.
"""

from __future__ import annotations

from typing import Any

from rest_framework.utils.serializer_helpers import ReturnDict, ReturnList

from common.errors import ApiError


def _messages(value: Any) -> list[str]:
    if isinstance(value, (ReturnList, list, tuple)):
        messages: list[str] = []
        for item in value:
            messages.extend(_messages(item))
        return messages
    if isinstance(value, (ReturnDict, dict)):
        messages = []
        for item in value.values():
            messages.extend(_messages(item))
        return messages
    return [str(value)]


def flatten_errors(errors: Any) -> dict:
    form_errors: list[str] = []
    field_errors: dict[str, list[str]] = {}

    items = errors.items() if hasattr(errors, "items") else []
    for field, value in items:
        if field == "non_field_errors":
            form_errors.extend(_messages(value))
        else:
            field_errors[field] = _messages(value)

    return {"formErrors": form_errors, "fieldErrors": field_errors}


def raise_validation_error(
    errors: Any, *, message: str = "Validation failed"
) -> None:
    raise ApiError(
        message,
        code="BAD_REQUEST",
        status=400,
        details={"issues": flatten_errors(errors)},
    )
