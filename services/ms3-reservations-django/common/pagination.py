"""
Pagination foundation.

Exact contract of the Node service (``src/utils/pagination.ts``):

    page       default 1, minimum 1
    limit      default 20, minimum 1, maximum 100
    response   {"data": [...], "pagination": {
                   "page", "limit", "total", "totalPages", "hasNext", "hasPrev"
               }}

Two deliberate details:

* A page past the end returns an **empty list** with the requested page echoed
  (Prisma did the same); DRF's default paginator would raise 404 instead.
* Non-numeric values fall back to the defaults instead of producing an
  invalid offset. The Express version produced ``NaN`` and a 500 in that
  case; this is a documented, safer deviation on an undefined input.
"""

from __future__ import annotations

import re
from math import ceil
from typing import Any

from django.db.models import QuerySet
from rest_framework.pagination import PageNumberPagination
from rest_framework.response import Response

_LEADING_INT = re.compile(r"^\s*([+-]?\d+)")


def _positive_int(raw: Any, default: int) -> int:
    """Parse the leading integer of a query-string value (clamped to >= 1)."""
    if raw is None:
        return default
    match = _LEADING_INT.match(str(raw))
    if not match:
        return default
    return max(1, int(match.group(1)))


class StandardResultsSetPagination(PageNumberPagination):
    """Opt-in paginator for collection endpoints such as ``/api/offers``."""

    page_size = 20
    page_query_param = "page"
    page_size_query_param = "limit"
    max_page_size = 100

    pagination: dict[str, int | bool] = {}

    def paginate_queryset(self, queryset, request, view=None):
        self.request = request

        # DRF views pass a DRF Request (query_params); plain Django requests
        # (test factory, probes) expose GET instead.
        params = getattr(request, "query_params", None)
        if params is None:
            params = request.GET

        page = _positive_int(params.get("page"), 1)
        limit = min(
            _positive_int(params.get("limit"), self.page_size),
            self.max_page_size,
        )

        total = queryset.count() if isinstance(queryset, QuerySet) else len(queryset)
        start = (page - 1) * limit
        items = list(queryset[start:start + limit])
        total_pages = ceil(total / limit) if total else 0

        self.pagination = {
            "page": page,
            "limit": limit,
            "total": total,
            "totalPages": total_pages,
            "hasNext": page < total_pages,
            "hasPrev": page > 1,
        }
        return items

    def get_paginated_response(self, data) -> Response:
        return Response({"data": data, "pagination": self.pagination})
