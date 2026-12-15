"""Django service layer for the FORSA MS4 Trust & Moderation microservice.

All HTTP work delegates to :func:`core.api_client.api_request` and
:func:`core.api_client.api_raw_request` so server-side session tokens,
automatic 401 refresh retries, and error propagation behave uniformly.
"""

from __future__ import annotations

import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any
from urllib.parse import quote, unquote, urlsplit, urlunsplit

from django.conf import settings
from django.http import HttpRequest

from core.api_client import ApiClientError, api_raw_request, api_request

MS4_SERVICE = 'ms4'

MAX_REPORT_PHOTO_BYTES = 5 * 1024 * 1024  # 5 MB (matches MS4 multer limit)
ALLOWED_REPORT_PHOTO_EXTENSIONS = frozenset({'.jpg', '.jpeg', '.png', '.webp'})
ALLOWED_REPORT_PHOTO_CONTENT_TYPES = frozenset(
    {'image/jpeg', 'image/jpg', 'image/png', 'image/webp'}
)
SAFE_INLINE_DOCUMENT_CONTENT_TYPES = frozenset(
    {'application/pdf', 'image/jpeg', 'image/png', 'image/webp'}
)
SAFE_INLINE_EVIDENCE_CONTENT_TYPES = frozenset(
    {'image/jpeg', 'image/png', 'image/webp'}
)

REPORT_REASONS = frozenset(
    {
        'EXPIRED_PRODUCT',
        'SPOILED_FOOD',
        'SHOP_CLOSED',
        'WRONG_QUANTITY',
        'HYGIENE_ISSUE',
        'MISLEADING_OFFER',
        'OTHER',
    }
)
MERCHANT_LIST_STATUSES = frozenset({'all', 'PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED'})
REPORT_LIST_STATUSES = frozenset({'all', 'OPEN', 'RESOLVED', 'DISMISSED', 'ARCHIVED'})
DATE_CHECK_LIST_STATUSES = frozenset({'manual', 'pending', 'approved', 'rejected', 'auto', 'all'})
OFFER_MODERATION_ACTIONS = frozenset({'APPROVE', 'REJECT'})
DATE_CHECK_DECISIONS = frozenset({'APPROVE', 'REJECT'})
REPORT_RESOLVE_STATUSES = frozenset({'RESOLVED', 'DISMISSED'})
ACCOUNT_TARGET_TYPES = frozenset({'ACCOUNT', 'SHOP'})

_SAFE_ID_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$')
_SAFE_FILENAME_RE = re.compile(r'^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$')
_MIME_TYPE_RE = re.compile(r'^[a-z0-9][a-z0-9!#$&^_.+-]*/[a-z0-9][a-z0-9!#$&^_.+-]*$')
_UNSAFE_URL_SCHEMES = frozenset({'javascript', 'data', 'vbscript', 'file', 'blob'})
_MAX_LOG_PAGE = 1_000_000


@dataclass(frozen=True, slots=True)
class BinaryFileResponse:
    """Binary payload and HTTP metadata proxied from MS4."""

    content: bytes
    status_code: int
    content_type: str
    content_disposition: str
    filename: str


def _bad_gateway(
    message: str = 'Réponse inattendue reçue du service MS4.',
) -> ApiClientError:
    return ApiClientError(message=message, status_code=502, code='BAD_GATEWAY')


def _require_mapping(payload: Any) -> dict[str, Any]:
    if not isinstance(payload, Mapping):
        raise _bad_gateway()
    return dict(payload)


def _require_request(request: HttpRequest | None) -> HttpRequest:
    if request is None:
        raise ValueError('An authenticated HttpRequest is required for this MS4 operation.')
    return request


def _normalize_id(value: Any, field_name: str = 'id') -> str:
    if isinstance(value, bool) or value is None:
        raise ValueError(f'Invalid {field_name}.')
    raw = str(value).strip()
    if not _SAFE_ID_RE.fullmatch(raw):
        raise ValueError(f'Invalid {field_name}.')
    return raw


def _normalize_filename(value: Any) -> str:
    if not isinstance(value, str):
        raise ValueError('Invalid filename.')
    raw = value.strip()
    if (
        not raw
        or '..' in raw
        or '/' in raw
        or '\\' in raw
        or '%' in raw
        or not _SAFE_FILENAME_RE.fullmatch(raw)
    ):
        raise ValueError('Invalid filename.')
    return raw


def _normalize_pagination(
    page: int,
    limit: int,
    *,
    max_limit: int = 100,
    max_page: int | None = None,
) -> tuple[int, int]:
    if isinstance(page, bool) or isinstance(limit, bool):
        raise ValueError('Pagination parameters must be integers.')
    page_num = int(page)
    limit_num = int(limit)
    if page_num < 1 or (max_page is not None and page_num > max_page):
        raise ValueError('Invalid page number.')
    if limit_num < 1 or limit_num > max_limit:
        raise ValueError('Invalid limit.')
    return page_num, limit_num


def _extract_filename_from_disposition(
    disposition: str,
    fallback: str,
) -> str:
    if not disposition:
        return fallback
    match = re.search(
        r"""filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?""",
        disposition,
        flags=re.IGNORECASE,
    )
    if not match:
        return fallback
    candidate = unquote(match.group(1)).strip()
    base = os.path.basename(candidate)
    if base and _SAFE_FILENAME_RE.fullmatch(base) and '..' not in base:
        return base
    return fallback


def normalize_mime_type(raw_content_type: Any) -> str:
    """Normalize a Content-Type header value by stripping parameters and whitespace."""
    if not isinstance(raw_content_type, str):
        return ''
    cleaned = ''.join(ch for ch in raw_content_type if ch >= ' ' and ch != '\x7f')
    essence = cleaned.split(';', 1)[0].strip().lower()
    if not essence or not _MIME_TYPE_RE.fullmatch(essence):
        return ''
    return essence


def _to_binary_response(response: Any, fallback_filename: str) -> BinaryFileResponse:
    headers = getattr(response, 'headers', None) or {}
    content_type = normalize_mime_type(headers.get('Content-Type')) or 'application/octet-stream'
    content_disposition = str(headers.get('Content-Disposition') or '')
    status_code = int(getattr(response, 'status_code', 200) or 200)
    content = getattr(response, 'content', b'')
    if not isinstance(content, (bytes, bytearray)):
        raise _bad_gateway('Flux binaire invalide reçu de MS4.')
    filename = _extract_filename_from_disposition(content_disposition, fallback_filename)
    return BinaryFileResponse(
        content=bytes(content),
        status_code=status_code,
        content_type=content_type,
        content_disposition=content_disposition,
        filename=filename,
    )


def _trusted_media_origins() -> set[tuple[str, str]]:
    origins: set[tuple[str, str]] = set()
    candidates = [
        getattr(settings, 'FORSA_MEDIA_BASE_URL', ''),
        (getattr(settings, 'FORSA_SERVICES', {}) or {}).get('ms2', ''),
    ]
    for raw in candidates:
        if not raw:
            continue
        parsed = urlsplit(str(raw).strip())
        if parsed.scheme in {'http', 'https'} and parsed.netloc:
            origins.add((parsed.scheme.lower(), parsed.netloc.lower()))
    return origins


def _extract_safe_media_filename(parsed) -> str | None:
    path = parsed.path
    if not path.startswith('/media/') or parsed.query or parsed.fragment:
        return None
    filename = path[len('/media/'):]
    if (
        not filename
        or filename.startswith('.')
        or '/' in filename
        or '\\' in filename
        or '%' in filename
        or '..' in filename
        or not _SAFE_FILENAME_RE.fullmatch(filename)
    ):
        return None
    return filename


def resolve_date_check_media_url(photo_url: Any) -> str | None:
    """Resolve and validate a DateCheck photo URL safely without fetching it.

    Accepts relative ``/media/<filename>`` paths (resolved against
    ``FORSA_MEDIA_BASE_URL``) or explicit ``http(s)`` URLs matching a configured
    trusted MS2/media origin AND the ``/media/<filename>`` single-segment rule.
    Rejects arbitrary external origins, credentials, unsafe schemes, query
    strings, fragments, and traversal sequences.
    """
    if not isinstance(photo_url, str):
        return None
    raw = ''.join(ch for ch in photo_url.strip() if ch >= ' ' and ch != '\x7f')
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
        if (scheme, parsed.netloc.lower()) not in _trusted_media_origins():
            return None
        filename = _extract_safe_media_filename(parsed)
        if not filename:
            return None
        return urlunsplit((scheme, parsed.netloc.lower(), f'/media/{filename}', '', ''))

    filename = _extract_safe_media_filename(parsed)
    if not filename:
        return None

    base = str(settings.FORSA_MEDIA_BASE_URL).rstrip('/')
    return f'{base}/{filename}'


def _prepare_report_photo(photo: Any) -> tuple[str, Any, str]:
    """Validate optional report evidence photo against MS4 upload constraints."""
    if isinstance(photo, tuple):
        if len(photo) != 3:
            raise ValueError('Invalid photo tuple.')
        raw_name, file_obj, raw_mime = photo
    else:
        raw_name = getattr(photo, 'name', '')
        file_obj = photo
        raw_mime = getattr(photo, 'content_type', '')

    base_name = os.path.basename(str(raw_name or '')).strip()
    _, ext = os.path.splitext(base_name)
    if not base_name or ext.lower() not in ALLOWED_REPORT_PHOTO_EXTENSIONS:
        raise ValueError(
            'Format de preuve non supporté (JPG, JPEG, PNG ou WEBP requis).'
        )

    content_type = str(raw_mime or '').split(';', 1)[0].strip().lower()
    if content_type not in ALLOWED_REPORT_PHOTO_CONTENT_TYPES:
        raise ValueError(
            'Type MIME non supporté pour la preuve (JPG, PNG ou WEBP requis).'
        )

    declared_size = getattr(file_obj, 'size', None)
    if isinstance(declared_size, int):
        if declared_size <= 0:
            raise ValueError('Le fichier image est vide.')
        if declared_size > MAX_REPORT_PHOTO_BYTES:
            raise ValueError('La taille du fichier dépasse la limite de 5 Mo.')
    elif isinstance(file_obj, (bytes, bytearray)):
        if len(file_obj) == 0:
            raise ValueError('Le fichier image est vide.')
        if len(file_obj) > MAX_REPORT_PHOTO_BYTES:
            raise ValueError('La taille du fichier dépasse la limite de 5 Mo.')
    elif hasattr(file_obj, 'read'):
        pos = file_obj.tell() if hasattr(file_obj, 'tell') else None
        chunk = file_obj.read(MAX_REPORT_PHOTO_BYTES + 1)
        if hasattr(file_obj, 'seek') and pos is not None:
            file_obj.seek(pos)
        if not chunk:
            raise ValueError('Le fichier image est vide.')
        if len(chunk) > MAX_REPORT_PHOTO_BYTES:
            raise ValueError('La taille du fichier dépasse la limite de 5 Mo.')

    return (base_name, file_obj, content_type)


# ─── Customer & Public Operations ─────────────────────────────────────────────


def fetch_shop_reviews(
    shop_id: str,
    *,
    page: int = 1,
    limit: int = 10,
    request: HttpRequest | None = None,
) -> dict[str, Any]:
    """Fetch public verified reviews and rating summary for a shop (`GET /api/reviews`)."""
    normalized_shop = _normalize_id(shop_id, 'shopId')
    page_num, limit_num = _normalize_pagination(page, limit, max_limit=50)
    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/reviews',
        request=request,
        params={
            'shopId': normalized_shop,
            'page': str(page_num),
            'limit': str(limit_num),
        },
    )
    return _require_mapping(payload)


def check_review_eligibility(
    request: HttpRequest,
    shop_id: str,
) -> dict[str, Any]:
    """Check whether the logged-in customer can review/report a shop."""
    auth_req = _require_request(request)
    normalized_shop = _normalize_id(shop_id, 'shopId')
    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/reviews/eligibility',
        request=auth_req,
        params={'shopId': normalized_shop},
    )
    return _require_mapping(payload)


def submit_review(
    request: HttpRequest,
    *,
    shop_id: str,
    rating: int,
    comment: str | None = None,
    offer_id: str | None = None,
    reservation_id: str | None = None,
) -> dict[str, Any]:
    """Submit a verified customer review (`POST /api/reviews`)."""
    auth_req = _require_request(request)
    normalized_shop = _normalize_id(shop_id, 'shopId')
    if isinstance(rating, bool):
        raise ValueError('Rating must be an integer between 1 and 5.')
    rating_int = int(rating)
    if rating_int < 1 or rating_int > 5:
        raise ValueError('Rating must be between 1 and 5.')

    body: dict[str, Any] = {
        'shopId': normalized_shop,
        'rating': rating_int,
    }
    if offer_id is not None and str(offer_id).strip():
        body['offerId'] = _normalize_id(offer_id, 'offerId')
    if reservation_id is not None and str(reservation_id).strip():
        body['reservationId'] = _normalize_id(reservation_id, 'reservationId')
    if comment is not None:
        trimmed = str(comment).strip()
        if len(trimmed) > 1000:
            raise ValueError('Comment must not exceed 1000 characters.')
        if trimmed:
            body['comment'] = trimmed

    payload = api_request(
        MS4_SERVICE,
        'POST',
        '/api/reviews',
        request=auth_req,
        json_data=body,
    )
    return _require_mapping(payload)


def fetch_my_reviews(request: HttpRequest) -> dict[str, Any]:
    """Fetch reviews submitted by the current authenticated user (`GET /api/reviews/mine`)."""
    auth_req = _require_request(request)
    payload = api_request(MS4_SERVICE, 'GET', '/api/reviews/mine', request=auth_req)
    return _require_mapping(payload)


def submit_report(
    request: HttpRequest,
    *,
    shop_id: str,
    reason: str,
    description: str,
    offer_id: str | None = None,
    reservation_id: str | None = None,
    photo: Any = None,
) -> dict[str, Any]:
    """Submit an anomaly report (`POST /api/reports`), supporting optional multipart ``photo``."""
    auth_req = _require_request(request)
    normalized_shop = _normalize_id(shop_id, 'shopId')

    normalized_reason = str(reason or '').strip().upper()
    if normalized_reason not in REPORT_REASONS:
        raise ValueError('Unsupported report reason.')

    trimmed_desc = str(description or '').strip()
    if len(trimmed_desc) < 10 or len(trimmed_desc) > 2000:
        raise ValueError('Description must be between 10 and 2000 characters.')

    fields: dict[str, str] = {
        'shopId': normalized_shop,
        'reason': normalized_reason,
        'description': trimmed_desc,
    }
    if offer_id is not None and str(offer_id).strip():
        fields['offerId'] = _normalize_id(offer_id, 'offerId')
    if reservation_id is not None and str(reservation_id).strip():
        fields['reservationId'] = _normalize_id(reservation_id, 'reservationId')

    if photo is not None:
        prepared_photo = _prepare_report_photo(photo)
        payload = api_request(
            MS4_SERVICE,
            'POST',
            '/api/reports',
            request=auth_req,
            data=fields,
            files={'photo': prepared_photo},
        )
    else:
        payload = api_request(
            MS4_SERVICE,
            'POST',
            '/api/reports',
            request=auth_req,
            json_data=fields,
        )
    return _require_mapping(payload)


def fetch_my_reports(request: HttpRequest) -> dict[str, Any]:
    """Fetch anomaly reports filed by the current user (`GET /api/reports/mine`)."""
    auth_req = _require_request(request)
    payload = api_request(MS4_SERVICE, 'GET', '/api/reports/mine', request=auth_req)
    return _require_mapping(payload)


# ─── Merchant Operations ──────────────────────────────────────────────────────


def fetch_merchant_received_reviews(
    request: HttpRequest,
    *,
    shop_id: str | None = None,
) -> dict[str, Any]:
    """Fetch reviews and star breakdown for an approved merchant shop."""
    auth_req = _require_request(request)
    params = (
        {'shopId': _normalize_id(shop_id, 'shopId')}
        if shop_id is not None and str(shop_id).strip()
        else None
    )
    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/reviews/merchant/mine',
        request=auth_req,
        params=params,
    )
    return _require_mapping(payload)


# ─── Admin Operations ─────────────────────────────────────────────────────────


def fetch_admin_dashboard(request: HttpRequest) -> dict[str, Any]:
    """Fetch admin moderation KPIs and recent audit logs (`GET /api/admin/dashboard`)."""
    auth_req = _require_request(request)
    payload = api_request(MS4_SERVICE, 'GET', '/api/admin/dashboard', request=auth_req)
    return _require_mapping(payload)


def fetch_admin_logs(
    request: HttpRequest,
    *,
    page: int = 1,
    limit: int = 20,
    action: str | None = None,
    actor_id: str | None = None,
    target_type: str | None = None,
    target_id: str | None = None,
    q: str | None = None,
    from_date: str | None = None,
    to_date: str | None = None,
) -> dict[str, Any]:
    """Fetch paginated and filtered moderation audit logs (`GET /api/admin/logs`)."""
    auth_req = _require_request(request)
    page_num, limit_num = _normalize_pagination(
        page, limit, max_limit=100, max_page=_MAX_LOG_PAGE
    )
    params: dict[str, str] = {
        'page': str(page_num),
        'limit': str(limit_num),
    }
    optional_filters = (
        ('action', action),
        ('actorId', actor_id),
        ('targetType', target_type),
        ('targetId', target_id),
        ('q', q),
        ('from', from_date),
        ('to', to_date),
    )
    for key, val in optional_filters:
        if val is not None and str(val).strip():
            params[key] = str(val).strip()

    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/admin/logs',
        request=auth_req,
        params=params,
    )
    return _require_mapping(payload)


def fetch_admin_merchants(
    request: HttpRequest,
    *,
    status: str = 'all',
    page: int = 1,
    limit: int = 20,
) -> dict[str, Any]:
    """Fetch paginated merchant verification dossiers (`GET /api/admin/merchants`)."""
    auth_req = _require_request(request)
    page_num, limit_num = _normalize_pagination(page, limit)
    raw_status = str(status or 'all').strip()
    normalized_status = 'all' if raw_status.lower() == 'all' else raw_status.upper()
    if normalized_status not in MERCHANT_LIST_STATUSES:
        raise ValueError('Invalid merchant status filter.')

    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/admin/merchants',
        request=auth_req,
        params={
            'status': normalized_status,
            'page': str(page_num),
            'limit': str(limit_num),
        },
    )
    return _require_mapping(payload)


def fetch_merchant_details(request: HttpRequest, shop_id: str) -> dict[str, Any]:
    """Fetch a single merchant dossier, reports, sanctions, rating, and logs."""
    auth_req = _require_request(request)
    normalized_shop = _normalize_id(shop_id, 'shopId')
    payload = api_request(
        MS4_SERVICE,
        'GET',
        f'/api/admin/merchants/{normalized_shop}',
        request=auth_req,
    )
    return _require_mapping(payload)


def fetch_merchant_documents(request: HttpRequest, shop_id: str) -> dict[str, Any]:
    """Fetch legal documents metadata for a merchant (`GET /api/admin/merchants/:id/documents`)."""
    auth_req = _require_request(request)
    normalized_shop = _normalize_id(shop_id, 'shopId')
    payload = api_request(
        MS4_SERVICE,
        'GET',
        f'/api/admin/merchants/{normalized_shop}/documents',
        request=auth_req,
    )
    return _require_mapping(payload)


def fetch_merchant_document_binary(
    request: HttpRequest,
    shop_id: str,
    filename: str,
) -> BinaryFileResponse:
    """Download a merchant legal document binary stream via MS4."""
    auth_req = _require_request(request)
    normalized_shop = _normalize_id(shop_id, 'shopId')
    normalized_file = _normalize_filename(filename)
    resp = api_raw_request(
        MS4_SERVICE,
        'GET',
        f'/api/admin/merchants/{normalized_shop}/documents/{quote(normalized_file, safe="")}',
        request=auth_req,
    )
    return _to_binary_response(resp, normalized_file)


def approve_merchant(request: HttpRequest, shop_id: str) -> dict[str, Any]:
    """Approve a pending merchant verification dossier."""
    auth_req = _require_request(request)
    normalized_shop = _normalize_id(shop_id, 'shopId')
    payload = api_request(
        MS4_SERVICE,
        'POST',
        f'/api/admin/merchants/{normalized_shop}/approve',
        request=auth_req,
    )
    return _require_mapping(payload)


def reject_merchant(
    request: HttpRequest,
    shop_id: str,
    *,
    reason: str,
) -> dict[str, Any]:
    """Reject a pending merchant dossier with a mandatory reason (min 5 chars)."""
    auth_req = _require_request(request)
    normalized_shop = _normalize_id(shop_id, 'shopId')
    trimmed_reason = str(reason or '').strip()
    if len(trimmed_reason) < 5:
        raise ValueError('Rejection reason must be at least 5 characters.')
    payload = api_request(
        MS4_SERVICE,
        'POST',
        f'/api/admin/merchants/{normalized_shop}/reject',
        request=auth_req,
        json_data={'reason': trimmed_reason},
    )
    return _require_mapping(payload)


def fetch_admin_offers(
    request: HttpRequest,
    *,
    page: int = 1,
    limit: int = 20,
) -> dict[str, Any]:
    """Fetch offer moderation queue (`GET /api/admin/offers`)."""
    auth_req = _require_request(request)
    page_num, limit_num = _normalize_pagination(page, limit)
    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/admin/offers',
        request=auth_req,
        params={'page': str(page_num), 'limit': str(limit_num)},
    )
    return _require_mapping(payload)


def moderate_offer(
    request: HttpRequest,
    offer_or_check_id: str,
    *,
    action: str,
    reason: str | None = None,
) -> dict[str, Any]:
    """Approve or reject an offer in moderation (`POST /api/admin/offers/:id/moderate`)."""
    auth_req = _require_request(request)
    normalized_id = _normalize_id(offer_or_check_id, 'offerId')
    normalized_action = str(action or '').strip().upper()
    if normalized_action not in OFFER_MODERATION_ACTIONS:
        raise ValueError('Action must be APPROVE or REJECT.')

    body: dict[str, Any] = {'action': normalized_action}
    if reason is not None:
        trimmed = str(reason).strip()
        if len(trimmed) > 1000:
            raise ValueError('Reason must not exceed 1000 characters.')
        if trimmed:
            body['reason'] = trimmed

    payload = api_request(
        MS4_SERVICE,
        'POST',
        f'/api/admin/offers/{normalized_id}/moderate',
        request=auth_req,
        json_data=body,
    )
    return _require_mapping(payload)


def fetch_admin_users(
    request: HttpRequest,
    *,
    page: int = 1,
    limit: int = 20,
) -> dict[str, Any]:
    """Fetch paginated accounts visible to MS4 (`GET /api/admin/users`)."""
    auth_req = _require_request(request)
    page_num, limit_num = _normalize_pagination(page, limit)
    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/admin/users',
        request=auth_req,
        params={'page': str(page_num), 'limit': str(limit_num)},
    )
    return _require_mapping(payload)


def suspend_account(
    request: HttpRequest,
    target_id: str,
    *,
    reason: str = 'ADMIN_MANUAL_SUSPENSION',
    target_type: str | None = None,
) -> dict[str, Any]:
    """Suspend an account or merchant shop (`POST /api/admin/accounts/:id/suspend`)."""
    auth_req = _require_request(request)
    normalized_id = _normalize_id(target_id, 'targetId')
    trimmed_reason = str(reason or '').strip()
    if len(trimmed_reason) < 5:
        raise ValueError('Suspension reason must be at least 5 characters.')

    body: dict[str, Any] = {'reason': trimmed_reason}
    if target_type is not None and str(target_type).strip():
        normalized_type = str(target_type).strip().upper()
        if normalized_type not in ACCOUNT_TARGET_TYPES:
            raise ValueError('targetType must be ACCOUNT or SHOP.')
        body['targetType'] = normalized_type

    payload = api_request(
        MS4_SERVICE,
        'POST',
        f'/api/admin/accounts/{normalized_id}/suspend',
        request=auth_req,
        json_data=body,
    )
    return _require_mapping(payload)


def reactivate_account(
    request: HttpRequest,
    target_id: str,
    *,
    target_type: str | None = None,
) -> dict[str, Any]:
    """Reactivate a suspended account or merchant shop (`POST /api/admin/accounts/:id/reactivate`)."""
    auth_req = _require_request(request)
    normalized_id = _normalize_id(target_id, 'targetId')
    body: dict[str, Any] = {}
    if target_type is not None and str(target_type).strip():
        normalized_type = str(target_type).strip().upper()
        if normalized_type not in ACCOUNT_TARGET_TYPES:
            raise ValueError('targetType must be ACCOUNT or SHOP.')
        body['targetType'] = normalized_type

    payload = api_request(
        MS4_SERVICE,
        'POST',
        f'/api/admin/accounts/{normalized_id}/reactivate',
        request=auth_req,
        json_data=body,
    )
    return _require_mapping(payload)


def fetch_admin_reports(
    request: HttpRequest,
    *,
    status: str = 'all',
    shop_id: str | None = None,
    page: int = 1,
    limit: int = 20,
) -> dict[str, Any]:
    """Fetch paginated anomaly reports (`GET /api/admin/reports`)."""
    auth_req = _require_request(request)
    page_num, limit_num = _normalize_pagination(page, limit)
    raw_status = str(status or 'all').strip()
    normalized_status = 'all' if raw_status.lower() == 'all' else raw_status.upper()
    if normalized_status not in REPORT_LIST_STATUSES:
        raise ValueError('Invalid report status filter.')

    params: dict[str, str] = {
        'status': normalized_status,
        'page': str(page_num),
        'limit': str(limit_num),
    }
    if shop_id is not None and str(shop_id).strip():
        params['shopId'] = _normalize_id(shop_id, 'shopId')

    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/admin/reports',
        request=auth_req,
        params=params,
    )
    return _require_mapping(payload)


def resolve_report(
    request: HttpRequest,
    report_id: str,
    *,
    status: str = 'RESOLVED',
    resolution_note: str | None = None,
) -> dict[str, Any]:
    """Resolve or dismiss an OPEN anomaly report (`POST /api/admin/reports/:id/resolve`)."""
    auth_req = _require_request(request)
    normalized_id = _normalize_id(report_id, 'reportId')
    normalized_status = str(status or '').strip().upper()
    if normalized_status not in REPORT_RESOLVE_STATUSES:
        raise ValueError('Resolution status must be RESOLVED or DISMISSED.')

    body: dict[str, Any] = {'status': normalized_status}
    if resolution_note is not None:
        trimmed = str(resolution_note).strip()
        if len(trimmed) > 1000:
            raise ValueError('Resolution note must not exceed 1000 characters.')
        if trimmed:
            body['resolutionNote'] = trimmed

    payload = api_request(
        MS4_SERVICE,
        'POST',
        f'/api/admin/reports/{normalized_id}/resolve',
        request=auth_req,
        json_data=body,
    )
    return _require_mapping(payload)


def fetch_admin_reviews(
    request: HttpRequest,
    *,
    shop_id: str | None = None,
    page: int = 1,
    limit: int = 20,
) -> dict[str, Any]:
    """Fetch paginated customer reviews for moderation (`GET /api/admin/reviews`)."""
    auth_req = _require_request(request)
    page_num, limit_num = _normalize_pagination(page, limit)
    params: dict[str, str] = {
        'page': str(page_num),
        'limit': str(limit_num),
    }
    if shop_id is not None and str(shop_id).strip():
        params['shopId'] = _normalize_id(shop_id, 'shopId')

    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/admin/reviews',
        request=auth_req,
        params=params,
    )
    return _require_mapping(payload)


def delete_admin_review(
    request: HttpRequest,
    review_id: str,
    *,
    reason: str | None = None,
) -> dict[str, Any]:
    """Delete a customer review, preserving optional JSON body (`DELETE /api/admin/reviews/:id`)."""
    auth_req = _require_request(request)
    normalized_id = _normalize_id(review_id, 'reviewId')
    body: dict[str, Any] = {}
    if reason is not None:
        trimmed = str(reason).strip()
        if len(trimmed) > 500:
            raise ValueError('Reason must not exceed 500 characters.')
        if trimmed:
            body['reason'] = trimmed

    payload = api_request(
        MS4_SERVICE,
        'DELETE',
        f'/api/admin/reviews/{normalized_id}',
        request=auth_req,
        json_data=body,
    )
    return _require_mapping(payload)


def fetch_date_checks(
    request: HttpRequest,
    *,
    status: str = 'manual',
    page: int = 1,
    limit: int = 20,
) -> dict[str, Any]:
    """Fetch OCR date verification checks (`GET /api/admin/date-checks`)."""
    auth_req = _require_request(request)
    page_num, limit_num = _normalize_pagination(page, limit)
    normalized_status = str(status or 'manual').strip().lower()
    if normalized_status not in DATE_CHECK_LIST_STATUSES:
        raise ValueError('Invalid date-check status filter.')

    payload = api_request(
        MS4_SERVICE,
        'GET',
        '/api/admin/date-checks',
        request=auth_req,
        params={
            'status': normalized_status,
            'page': str(page_num),
            'limit': str(limit_num),
        },
    )
    return _require_mapping(payload)


def decide_date_check(
    request: HttpRequest,
    check_or_offer_id: str,
    *,
    decision: str,
    note: str | None = None,
) -> dict[str, Any]:
    """Approve or reject a pending/manual OCR date check (`POST /api/admin/date-checks/:id/decide`)."""
    auth_req = _require_request(request)
    normalized_id = _normalize_id(check_or_offer_id, 'dateCheckId')
    normalized_decision = str(decision or '').strip().upper()
    if normalized_decision not in DATE_CHECK_DECISIONS:
        raise ValueError('Decision must be APPROVE or REJECT.')

    body: dict[str, Any] = {'decision': normalized_decision}
    if note is not None:
        trimmed = str(note).strip()
        if len(trimmed) > 1000:
            raise ValueError('Note must not exceed 1000 characters.')
        if trimmed:
            body['note'] = trimmed

    payload = api_request(
        MS4_SERVICE,
        'POST',
        f'/api/admin/date-checks/{normalized_id}/decide',
        request=auth_req,
        json_data=body,
    )
    return _require_mapping(payload)


def fetch_report_evidence_binary(
    request: HttpRequest,
    filename_or_url: str,
) -> BinaryFileResponse:
    """Download protected anomaly report photo evidence (`GET /api/reports/evidence/:filename`)."""
    auth_req = _require_request(request)
    raw = str(filename_or_url or '').strip()
    prefix = '/api/reports/evidence/'
    if raw.startswith(prefix):
        raw = raw[len(prefix):]
    normalized_file = _normalize_filename(raw)
    resp = api_raw_request(
        MS4_SERVICE,
        'GET',
        f'/api/reports/evidence/{quote(normalized_file, safe="")}',
        request=auth_req,
    )
    return _to_binary_response(resp, normalized_file)
