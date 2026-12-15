"""Catalogue views for FORSA public offers and merchant entrypoints."""

from __future__ import annotations

import logging
from decimal import Decimal
from typing import Any
from urllib.parse import urlencode

from django.http import Http404
from django.shortcuts import render
from django.views.decorators.http import require_GET

from catalogue.formatters import (
    format_datetime,
    format_discount,
    format_price,
    format_status,
)
from catalogue.forms import OfferFilterForm
from catalogue.services import (
    _normalize_offer_id,
    fetch_categories,
    fetch_offer,
    fetch_offers,
)
from core.api_client import ApiClientError

logger = logging.getLogger(__name__)

_PUBLIC_OFFER_STATUSES = frozenset({'ACTIVE', 'SOLD_OUT', 'EXPIRED'})
_MAX_PAGE_DIGITS = 9
_FILTER_FIELDS = ('q', 'category', 'minPrice', 'maxPrice', 'minDiscount', 'sort')


def _parse_page_param(raw_page: str | None) -> int:
    """Return a positive ASCII integer page number, falling back safely to 1."""
    if not raw_page:
        return 1
    raw = raw_page.strip()
    if (
        not raw
        or len(raw) > _MAX_PAGE_DIGITS
        or not raw.isascii()
        or not raw.isdigit()
    ):
        return 1
    page = int(raw)
    return page if page >= 1 else 1


def _serialize_filter_value(value: Any) -> str:
    if isinstance(value, Decimal):
        return format(value, 'f')
    return str(value)


def _extract_validated_filters(form: OfferFilterForm) -> dict[str, Any]:
    """Extract only validated, non-empty filter values from OfferFilterForm."""
    form.is_valid()
    cleaned = getattr(form, 'cleaned_data', {}) or {}
    errors = form.errors

    # If the minPrice <= maxPrice cross-field rule failed in clean(), Django
    # removes maxPrice from cleaned_data; omit minPrice too so a broken range
    # does not silently filter with half a price bound.
    max_price_errors = errors.as_data().get('maxPrice', [])
    drop_price_pair = any(err.code is None for err in max_price_errors)

    filters: dict[str, Any] = {}
    for field_name in _FILTER_FIELDS:
        if field_name in errors:
            continue
        if drop_price_pair and field_name in {'minPrice', 'maxPrice'}:
            continue
        value = cleaned.get(field_name)
        if value is not None and value != '':
            filters[field_name] = value
    return filters


def _build_filter_query_params(filters: dict[str, Any]) -> list[tuple[str, str]]:
    return [
        (key, _serialize_filter_value(filters[key]))
        for key in _FILTER_FIELDS
        if key in filters
    ]


def _build_page_url(
    base_path: str,
    query_params: list[tuple[str, str]],
    page_number: int,
) -> str:
    params = [*query_params, ('page', str(page_number))]
    return f'{base_path}?{urlencode(params)}'


def _friendly_ms2_error(exc: ApiClientError, fallback_message: str) -> str:
    """Map an ApiClientError to a safe, user-facing French message."""
    if exc.code == 'SERVICE_UNAVAILABLE':
        return 'Le service catalogue est temporairement indisponible. Veuillez réessayer.'
    if exc.code == 'GATEWAY_TIMEOUT':
        return 'Le service catalogue met trop de temps à répondre. Veuillez réessayer.'
    if exc.code == 'BAD_GATEWAY':
        return 'Réponse inattendue du service catalogue. Veuillez réessayer.'
    return fallback_message


@require_GET
def home(request):
    """FORSA landing page."""
    return render(request, 'core/home.html')


def _build_offer_card(offer):
    """Build display-ready public offer card metadata from an Offer dataclass."""
    status = (offer.status or '').strip().upper()
    return {
        'offer': offer,
        'formatted_original_price': format_price(offer.original_price),
        'formatted_discounted_price': format_price(offer.discounted_price),
        'formatted_discount': format_discount(offer.discount_percent),
        'formatted_expires_at': format_datetime(offer.expires_at),
        'status_label': format_status(status),
        'is_available': status == 'ACTIVE',
        'is_sold_out': status == 'SOLD_OUT',
        'is_expired': status == 'EXPIRED',
    }


@require_GET
def offer_list(request):
    """Public catalogue listing with validated filters, categories, and pagination."""
    form = OfferFilterForm(data=request.GET)
    validated_filters = _extract_validated_filters(form)
    requested_page = _parse_page_param(request.GET.get('page'))

    categories = ()
    categories_error = None
    try:
        categories = fetch_categories()
    except ApiClientError as exc:
        logger.warning('MS2 fetch_categories failed (%s): %s', exc.code, exc.message)
        categories_error = _friendly_ms2_error(
            exc,
            'Impossible de charger les catégories pour le moment.',
        )

    offers = ()
    pagination = None
    offers_error = None
    try:
        offer_page = fetch_offers({**validated_filters, 'page': requested_page})
        offers = offer_page.offers
        pagination = offer_page.pagination
    except ApiClientError as exc:
        logger.warning('MS2 fetch_offers failed (%s): %s', exc.code, exc.message)
        offers_error = _friendly_ms2_error(
            exc,
            'Impossible de charger les offres pour le moment.',
        )

    current_page = pagination.page if pagination is not None else requested_page
    query_params = _build_filter_query_params(validated_filters)
    filter_query_string = urlencode(query_params)
    active_filters = dict(query_params)

    prev_page_url = (
        _build_page_url(request.path, query_params, current_page - 1)
        if pagination is not None and pagination.has_prev and current_page > 1
        else None
    )
    next_page_url = (
        _build_page_url(request.path, query_params, current_page + 1)
        if pagination is not None and pagination.has_next
        else None
    )

    api_error = offers_error or categories_error
    offer_cards = tuple(_build_offer_card(offer) for offer in offers)

    context = {
        'form': form,
        'categories': categories,
        'offers': offers,
        'offer_cards': offer_cards,
        'pagination': pagination,
        'current_page': current_page,
        'api_error': api_error,
        'categories_error': categories_error,
        'offers_error': offers_error,
        'active_filters': active_filters,
        'filter_query_string': filter_query_string,
        'prev_page_url': prev_page_url,
        'next_page_url': next_page_url,
    }
    return render(request, 'catalogue/offer_list.html', context)


@require_GET
def offer_detail(request, offer_id):
    """Public offer detail view with strict ID and status validation."""
    try:
        normalized_id = _normalize_offer_id(offer_id)
    except ValueError as exc:
        raise Http404('Offre introuvable.') from exc

    offer = None
    api_error = None
    try:
        offer = fetch_offer(normalized_id)
    except ValueError as exc:
        raise Http404('Offre introuvable.') from exc
    except ApiClientError as exc:
        if exc.status_code == 404:
            raise Http404('Offre introuvable.') from exc
        logger.warning(
            'MS2 fetch_offer(%s) failed (%s): %s',
            normalized_id,
            exc.code,
            exc.message,
        )
        api_error = _friendly_ms2_error(
            exc,
            'Impossible de charger cette offre pour le moment.',
        )

    if offer is not None:
        status = (offer.status or '').strip().upper()
        if status not in _PUBLIC_OFFER_STATUSES:
            raise Http404('Offre introuvable.')

        is_available = status == 'ACTIVE'
        is_sold_out = status == 'SOLD_OUT'
        is_expired = status == 'EXPIRED'
        is_read_only = status in {'SOLD_OUT', 'EXPIRED'}
        status_label = format_status(status)

        formatted_original_price = format_price(offer.original_price)
        formatted_discounted_price = format_price(offer.discounted_price)
        formatted_discount = format_discount(offer.discount_percent)
        formatted_expires_at = format_datetime(offer.expires_at)
    else:
        status = ''
        is_available = False
        is_sold_out = False
        is_expired = False
        is_read_only = True
        status_label = ''
        formatted_original_price = ''
        formatted_discounted_price = ''
        formatted_discount = ''
        formatted_expires_at = ''

    context = {
        'offer': offer,
        'offer_status': status,
        'offer_status_label': status_label,
        'is_available': is_available,
        'is_sold_out': is_sold_out,
        'is_expired': is_expired,
        'is_read_only': is_read_only,
        'formatted_original_price': formatted_original_price,
        'formatted_discounted_price': formatted_discounted_price,
        'formatted_discount': formatted_discount,
        'formatted_expires_at': formatted_expires_at,
        'api_error': api_error,
    }
    return render(request, 'catalogue/offer_detail.html', context)


@require_GET
def merchant_dashboard(request):
    """Merchant area placeholder until MS2 merchant screens are implemented."""
    return render(
        request,
        'core/placeholder.html',
        {
            'page_title': 'Espace commerçant',
            'page_lead': (
                "Le tableau de bord commerçant, la gestion des offres et l'envoi des "
                "photos seront branchés sur le service catalogue (MS2)."
            ),
            'phase_label': 'Phases 3 et 6',
            'notes': [
                "Création de la boutique et dépôt des trois justificatifs (MS1) : Phase 3.",
                "Liste, création, modification et photos des offres (MS2) : Phase 6.",
                "La publication d'offres est actuellement bloquée par des écarts côté "
                "backend (voir le rapport des blocages).",
            ],
            'icon': 'shop',
        },
    )
