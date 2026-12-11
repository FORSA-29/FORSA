"""Request validation for MS2 internal stock endpoints (Phase 3.4)."""

from __future__ import annotations

from rest_framework import serializers

from catalogue.serializers import StrictNumberField, StrictUUIDField


class StockOperationSerializer(serializers.Serializer):
    """Validates POST /internal/offers/{id}/{reserve,release,pickup} bodies.

    Matches Node's ``ReserveSchema`` / ``ReleaseSchema`` / ``PickupSchema``:
      * ``quantity``: strict positive integer
      * ``reservationId``: UUID string
    """

    quantity = StrictNumberField(integer=True, positive=True)
    reservationId = StrictUUIDField()
