"""Read-only access to the public MS2 catalogue API.

This module is the only place where the Django presentation layer talks to
MS2. It reuses :func:`core.api_client.api_request` for all HTTP work and
converts the raw API payloads into small, presentation-safe value objects.

Design rules enforced here:

* Every call is public: ``request=None`` so no session JWT is ever sent.
* Only the verified public query parameters are forwarded.
* ``limit=12`` and ``available=true`` are always enforced.
* Internal identifiers and moderation fields (``merchantId``, ``shopId``,
  ``categoryId``, ``rejectionReason``, ``datePhotoUrl``, ``productExpiryDate``)
  never leave this module.
* Malformed API responses raise :class:`core.api_client.ApiClientError`; they
  are never replaced with invented data.
"""

from __future__ import annotations

import math
import re
from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime, timezone as dt_timezone
from decimal import Decimal, InvalidOperation
from typing import Any
from urllib.parse import urlsplit, urlunsplit

from django.conf import settings
from django.utils.dateparse import parse_datetime

from core.api_client import ApiClientError, api_request

MS2_SERVICE = 'ms2'
PAGE_SIZE = 12
ALLOWED_SORTS = ('deadline', 'price', 'discount')

# Filter guards. The MS2 contract accepts plain decimal prices; exponent
# notation and unbounded magnitudes would be expanded by ``format(..., 'f')``
# and forwarded as an arbitrarily large query string.
MAX_PRICE = Decimal('999999999.99')
MAX_PRICE_DECIMALS = 2
MAX_SEARCH_LENGTH = 120
MAX_CATEGORY_LENGTH = 80
ALLOWED_FILTER_KEYS = frozenset(
    {'q', 'category', 'minPrice', 'maxPrice', 'minDiscount', 'sort', 'page'}
)

_CATEGORY_SLUG_RE = re.compile(r'^[a-z0-9]+(?:-[a-z0-9]+)*$')
# Merchant-created offers use UUIDs, but the MS2 demo seed uses ids such as
# ``offer-demo-00000000-0000-0000-0000-000000000001``. Both must be accepted
# while still rejecting path traversal and URL injection.
_OFFER_ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$')

_UNSAFE_URL_SCHEMES = frozenset({'javascript', 'data', 'vbscript', 'file', 'blob'})


# ─── Presentation-safe value objects ──────────────────────────────────────────


@dataclass(frozen=True, slots=True)
class Category:
    slug: str
    name_fr: str
    name_ar: str
    icon: str
    sort_order: int | None = None


@dataclass(frozen=True, slots=True)
class OfferCategory:
    slug: str
    name_fr: str
    name_ar: str
    icon: str


@dataclass(frozen=True, slots=True)
class Shop:
    name: str
    address: str
    latitude: float | None
    longitude: float | None
    average_rating: float
    sales_count: int


@dataclass(frozen=True, slots=True)
class OfferPhoto:
    url: str
    sort_order: int


@dataclass(frozen=True, slots=True)
class Offer:
    id: str
    name: str
    description: str
    original_price: Decimal
    discounted_price: Decimal
    discount_percent: int
    quantity_available: int
    expires_at: datetime | None
    status: str
    photos: tuple[OfferPhoto, ...]
    category: OfferCategory | None
    shop: Shop | None


@dataclass(frozen=True, slots=True)
class Pagination:
    page: int
    limit: int
    total: int
    total_pages: int
    has_next: bool
    has_prev: bool


@dataclass(frozen=True, slots=True)
class OfferPage:
    offers: tuple[Offer, ...]
    pagination: Pagination


# ─── Defensive coercion helpers ───────────────────────────────────────────────


def _text(value: Any, default: str = '') -> str:
    if isinstance(value, str):
        return value
    if value is None:
        return default
    if isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return str(value)
    return default


def _to_int(value: Any, default: int = 0) -> int:
    if isinstance(value, bool) or value is None:
        return default
    if isinstance(value, int):
        return value
    if isinstance(value, Decimal):
        return int(value) if value.is_finite() else default
    if isinstance(value, float):
        return int(value) if math.isfinite(value) else default
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return default
        try:
            return int(raw)
        except ValueError:
            try:
                number = Decimal(raw)
            except InvalidOperation:
                return default
            return int(number) if number.is_finite() else default
    return default


def _to_decimal(value: Any, default: Decimal | None = None) -> Decimal:
    result = Decimal('0') if default is None else default
    if value is None or isinstance(value, bool):
        return result
    try:
        number = value if isinstance(value, Decimal) else Decimal(str(value).strip())
    except (InvalidOperation, ValueError):
        return result
    if not number.is_finite() or number < 0:
        return result
    return number


def _to_optional_float(value: Any) -> float | None:
    if value is None or isinstance(value, bool):
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if math.isfinite(number) else None


def _to_datetime(value: Any) -> datetime | None:
    if not isinstance(value, str) or not value.strip():
        return None
    raw = value.strip()
    if 'T' not in raw and ' ' not in raw:
        # Reject date-only values: the API contract always sends a datetime.
        return None
    try:
        parsed = parse_datetime(raw)
        if parsed is None:
            parsed = datetime.fromisoformat(raw.replace('Z', '+00:00'))
    except (TypeError, ValueError):
        # parse_datetime raises ValueError for ISO-shaped but impossible dates
        # (e.g. 2026-02-30T10:00:00Z); a malformed date must never crash a page.
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=dt_timezone.utc)
    return parsed


def _to_bool(value: Any, default: bool = False) -> bool:
    if isinstance(value, bool):
        return value
    if isinstance(value, int) and value in (0, 1):
        return bool(value)
    if isinstance(value, str):
        normalized = value.strip().lower()
        if normalized in {'true', '1'}:
            return True
        if normalized in {'false', '0'}:
            return False
    return default


# ─── Media URL safety ─────────────────────────────────────────────────────────


def _safe_media_url(value: Any) -> str | None:
    """Return a safe http(s) media URL, or ``None`` for anything else.

    MS2 stores absolute URLs (``${MEDIA_BASE_URL}/${file}``), but relative
    ``/media/...`` paths are also accepted and resolved against the configured
    media base. Unsafe schemes (``javascript:``, ``data:``, ``file:``, ...),
    protocol-relative URLs, credentials and path traversal are rejected.
    """
    if not isinstance(value, str):
        return None
    raw = ''.join(char for char in value.strip() if char >= ' ' and char != '\x7f')
    if not raw or raw.startswith('//'):
        return None
    if raw.split(':', 1)[0].strip().lower() in _UNSAFE_URL_SCHEMES:
        return None

    try:
        parsed = urlsplit(raw)
    except ValueError:
        return None
    if parsed.scheme:
        scheme = parsed.scheme.lower()
        if scheme not in {'http', 'https'}:
            return None
        if not parsed.netloc or parsed.username or parsed.password:
            return None
        return urlunsplit((scheme, parsed.netloc, parsed.path, parsed.query, ''))

    path = parsed.path
    if not path.startswith('/media/'):
        return None
    filename = path[len('/media/'):]
    if (
        not filename
        or filename.startswith('.')
        or '/' in filename
        or '\\' in filename
        or '%' in filename
    ):
        return None
    if parsed.query or parsed.fragment:
        return None

    base = str(settings.FORSA_MEDIA_BASE_URL).rstrip('/')
    return f'{base}/{filename}'


# ─── Payload normalisation ────────────────────────────────────────────────────


def _bad_gateway(message: str = 'Réponse inattendue reçue du service MS2.') -> ApiClientError:
    return ApiClientError(message=message, status_code=502, code='BAD_GATEWAY')


def _require_mapping(payload: Any) -> Mapping[str, Any]:
    if not isinstance(payload, Mapping):
        raise _bad_gateway()
    return payload


def _require_list(payload: Any) -> list[Any]:
    data = _require_mapping(payload).get('data')
    if not isinstance(data, list):
        raise _bad_gateway()
    return data


def _build_category(raw: Any, *, with_sort_order: bool) -> Category:
    source = raw if isinstance(raw, Mapping) else {}
    return Category(
        slug=_text(source.get('slug')),
        name_fr=_text(source.get('nameFr')),
        name_ar=_text(source.get('nameAr')),
        icon=_text(source.get('icon')),
        sort_order=_to_int(source.get('sortOrder'), 0) if with_sort_order else None,
    )


def _build_offer_category(raw: Any) -> OfferCategory | None:
    if not isinstance(raw, Mapping):
        return None
    return OfferCategory(
        slug=_text(raw.get('slug')),
        name_fr=_text(raw.get('nameFr')),
        name_ar=_text(raw.get('nameAr')),
        icon=_text(raw.get('icon')),
    )


def _build_shop(raw: Any) -> Shop | None:
    if not isinstance(raw, Mapping):
        return None
    rating = _to_optional_float(raw.get('averageRating'))
    return Shop(
        name=_text(raw.get('name')),
        address=_text(raw.get('address')),
        latitude=_to_optional_float(raw.get('latitude')),
        longitude=_to_optional_float(raw.get('longitude')),
        average_rating=rating if rating is not None and rating >= 0 else 0.0,
        sales_count=max(0, _to_int(raw.get('salesCount'), 0)),
    )


def _build_photos(raw: Any) -> tuple[OfferPhoto, ...]:
    if not isinstance(raw, list):
        return ()
    photos: list[OfferPhoto] = []
    for item in raw:
        if not isinstance(item, Mapping):
            continue
        url = _safe_media_url(item.get('url'))
        if not url:
            continue
        photos.append(
            OfferPhoto(url=url, sort_order=_to_int(item.get('sortOrder'), 0))
        )
    photos.sort(key=lambda photo: photo.sort_order)
    return tuple(photos)


def _build_offer(raw: Any) -> Offer | None:
    if not isinstance(raw, Mapping):
        return None
    offer_id = _text(raw.get('id')).strip()
    if not offer_id or not _OFFER_ID_RE.fullmatch(offer_id):
        # Without a safe id the offer cannot be linked or displayed; do not invent one.
        return None

    discount = _to_int(raw.get('discountPercent'), 0)
    return Offer(
        id=offer_id,
        name=_text(raw.get('name')),
        description=_text(raw.get('description')),
        original_price=_to_decimal(raw.get('originalPrice')),
        discounted_price=_to_decimal(raw.get('discountedPrice')),
        discount_percent=min(100, max(0, discount)),
        quantity_available=max(0, _to_int(raw.get('quantityAvailable'), 0)),
        expires_at=_to_datetime(raw.get('expiresAt')),
        status=_text(raw.get('status')).strip().upper(),
        photos=_build_photos(raw.get('photos')),
        category=_build_offer_category(raw.get('category')),
        shop=_build_shop(raw.get('shop')),
    )


def _build_pagination(raw: Any) -> Pagination:
    if not isinstance(raw, Mapping):
        raise _bad_gateway()
    page = max(1, _to_int(raw.get('page'), 1))
    limit = max(1, _to_int(raw.get('limit'), PAGE_SIZE))
    total = max(0, _to_int(raw.get('total'), 0))
    total_pages = max(0, _to_int(raw.get('totalPages'), 0))
    return Pagination(
        page=page,
        limit=limit,
        total=total,
        total_pages=total_pages,
        has_next=_to_bool(raw.get('hasNext'), page < total_pages),
        has_prev=_to_bool(raw.get('hasPrev'), page > 1),
    )


# ─── Query parameter validation ───────────────────────────────────────────────


def _is_blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _decimal_param(name: str, value: Any) -> Decimal:
    if isinstance(value, bool):
        raise ValueError(f'Invalid value for {name}.')
    if isinstance(value, str) and 'e' in value.strip().lower():
        # Reject exponent notation: ``1e1000000`` would expand to a million
        # characters once rendered with ``format(..., 'f')``.
        raise ValueError(f'Invalid value for {name}.')
    try:
        number = value if isinstance(value, Decimal) else Decimal(str(value).strip())
    except (InvalidOperation, ValueError, TypeError):
        raise ValueError(f'Invalid value for {name}.') from None
    if not number.is_finite() or number < 0:
        raise ValueError(f'Invalid value for {name}.')
    if number > MAX_PRICE:
        raise ValueError(f'Invalid value for {name}.')
    if number.as_tuple().exponent < -MAX_PRICE_DECIMALS:
        # More than two decimal places cannot be a meaningful price in DZD.
        raise ValueError(f'Invalid value for {name}.')
    return number


def _page_param(value: Any) -> int:
    if isinstance(value, bool):
        raise ValueError('Invalid value for page.')
    if isinstance(value, int):
        page = value
    elif isinstance(value, str):
        raw = value.strip()
        # ``str.isdigit`` accepts exotic numeric characters (e.g. "²") that
        # ``int()`` rejects, so require plain ASCII digits explicitly.
        if not raw or not raw.isascii() or not raw.isdigit():
            raise ValueError('Invalid value for page.')
        page = int(raw)
    else:
        raise ValueError('Invalid value for page.')
    if page < 1:
        raise ValueError('Invalid value for page.')
    return page


def _discount_param(value: Any) -> int:
    number = _decimal_param('minDiscount', value)
    if number != number.to_integral_value() or number > 100:
        raise ValueError('Invalid value for minDiscount.')
    return int(number)


def _offer_filters(filters: Any) -> dict[str, str]:
    if filters is None:
        filters = {}
    if not isinstance(filters, Mapping):
        raise ValueError('filters must be a mapping.')

    unknown = set(filters) - ALLOWED_FILTER_KEYS
    if unknown:
        names = ', '.join(sorted(str(name) for name in unknown))
        raise ValueError(f'Unsupported filter(s): {names}.')

    params: dict[str, str] = {'limit': str(PAGE_SIZE), 'available': 'true'}

    query = filters.get('q')
    if not _is_blank(query):
        if not isinstance(query, str):
            raise ValueError('Invalid value for q.')
        stripped = query.strip()
        if len(stripped) > MAX_SEARCH_LENGTH:
            raise ValueError('Invalid value for q.')
        params['q'] = stripped

    category = filters.get('category')
    if not _is_blank(category):
        if not isinstance(category, str):
            raise ValueError('Invalid value for category.')
        slug = category.strip()
        if len(slug) > MAX_CATEGORY_LENGTH or not _CATEGORY_SLUG_RE.fullmatch(slug):
            raise ValueError('Invalid value for category.')
        params['category'] = slug

    min_price = filters.get('minPrice')
    max_price = filters.get('maxPrice')
    parsed_min = None if _is_blank(min_price) else _decimal_param('minPrice', min_price)
    parsed_max = None if _is_blank(max_price) else _decimal_param('maxPrice', max_price)
    if parsed_min is not None:
        params['minPrice'] = format(parsed_min, 'f')
    if parsed_max is not None:
        params['maxPrice'] = format(parsed_max, 'f')
    if parsed_min is not None and parsed_max is not None and parsed_min > parsed_max:
        raise ValueError('minPrice must not be greater than maxPrice.')

    min_discount = filters.get('minDiscount')
    if not _is_blank(min_discount):
        params['minDiscount'] = str(_discount_param(min_discount))

    sort = filters.get('sort')
    if not _is_blank(sort):
        if not isinstance(sort, str):
            raise ValueError('Invalid value for sort.')
        normalized = sort.strip().lower()
        if normalized not in ALLOWED_SORTS:
            raise ValueError('Invalid value for sort.')
        params['sort'] = normalized

    page = filters.get('page')
    if not _is_blank(page):
        params['page'] = str(_page_param(page))

    return params


def _normalize_offer_id(offer_id: Any) -> str:
    if isinstance(offer_id, bool) or offer_id is None:
        raise ValueError('Invalid offer id.')
    raw = str(offer_id).strip()
    if not _OFFER_ID_RE.fullmatch(raw):
        raise ValueError('Invalid offer id.')
    return raw


# ─── Public API ───────────────────────────────────────────────────────────────


def fetch_categories() -> tuple[Category, ...]:
    """Return all public MS2 categories, ordered by the API as-is."""
    payload = api_request(MS2_SERVICE, 'GET', '/api/categories', request=None)
    return tuple(
        _build_category(item, with_sort_order=True)
        for item in _require_list(payload)
        if isinstance(item, Mapping)
    )


def fetch_offers(filters: Mapping[str, Any] | None = None) -> OfferPage:
    """Return one page of active public offers.

    Only ``q``, ``category``, ``minPrice``, ``maxPrice``, ``minDiscount``,
    ``sort`` and ``page`` are accepted. ``limit`` and ``available`` cannot be
    overridden. Unknown or invalid input raises :class:`ValueError` before any
    HTTP call is made.
    """
    params = _offer_filters(filters)
    payload = api_request(
        MS2_SERVICE,
        'GET',
        '/api/offers',
        request=None,
        params=params,
    )
    mapping = _require_mapping(payload)
    data = mapping.get('data')
    if not isinstance(data, list):
        raise _bad_gateway()

    offers = tuple(
        offer for item in data if (offer := _build_offer(item)) is not None
    )
    return OfferPage(
        offers=offers,
        pagination=_build_pagination(mapping.get('pagination')),
    )


def fetch_offer(offer_id: Any) -> Offer:
    """Return a single public offer or raise the MS2 error unchanged."""
    normalized_id = _normalize_offer_id(offer_id)
    payload = api_request(
        MS2_SERVICE,
        'GET',
        f'/api/offers/{normalized_id}',
        request=None,
    )
    data = _require_mapping(payload).get('data')
    offer = _build_offer(data)
    if offer is None:
        raise _bad_gateway()
    return offer
