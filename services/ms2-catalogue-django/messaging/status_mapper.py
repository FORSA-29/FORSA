"""Map MS1/event shop statuses onto MS2's ShopStatus enum.

Direct port of ``services/ms2-catalogue/src/utils/statusMapper.ts``.
"""

from __future__ import annotations

from shops.models import ShopStatus

_STATUS_MAP: dict[str, str] = {
    "APPROVED": ShopStatus.ACTIVE,
    "ACTIVE": ShopStatus.ACTIVE,
    "SUSPENDED": ShopStatus.SUSPENDED,
    "PENDING": ShopStatus.CLOSED,
    "REJECTED": ShopStatus.CLOSED,
    "CLOSED": ShopStatus.CLOSED,
}


def map_shop_status(raw: object) -> str | None:
    """Return the matching ``ShopStatus`` value, or ``None`` if unknown."""
    if not isinstance(raw, str):
        return None
    return _STATUS_MAP.get(raw.strip().upper())
