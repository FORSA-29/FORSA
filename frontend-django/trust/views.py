"""Customer and merchant Trust & Moderation (MS4) views."""

from __future__ import annotations

import logging
import os
from datetime import datetime
from typing import Any
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from django.contrib import messages
from django.http import Http404, HttpResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.views.decorators.http import require_GET, require_http_methods, require_POST

from core.api_client import ApiClientError, clear_session_auth, get_session_user
from core.decorators import approved_merchant_required, get_safe_redirect_url, role_required
from trust.formatters import (
    format_confidence,
    format_date_algiers,
    format_date_check_result,
    format_date_check_status,
    format_datetime_algiers,
    format_rating,
    format_report_reason,
    format_report_status,
    format_sanction_type,
    format_verification_status,
)
from trust.forms import (
    AuditLogFilterForm,
    DateCheckDecideForm,
    MerchantRejectForm,
    OfferModerateForm,
    ReportCreateForm,
    ReportResolveForm,
    ReviewCreateForm,
    ReviewDeleteForm,
    ShopLookupForm,
    SuspendAccountForm,
)
from trust.services import (
    ACCOUNT_TARGET_TYPES,
    DATE_CHECK_LIST_STATUSES,
    MERCHANT_LIST_STATUSES,
    REPORT_LIST_STATUSES,
    SAFE_INLINE_DOCUMENT_CONTENT_TYPES,
    SAFE_INLINE_EVIDENCE_CONTENT_TYPES,
    BinaryFileResponse,
    _normalize_filename,
    _normalize_id,
    approve_merchant,
    check_review_eligibility,
    decide_date_check,
    delete_admin_review,
    fetch_admin_dashboard,
    fetch_admin_logs,
    fetch_admin_merchants,
    fetch_admin_offers,
    fetch_admin_reports,
    fetch_admin_reviews,
    fetch_admin_users,
    fetch_date_checks,
    fetch_merchant_details,
    fetch_merchant_document_binary,
    fetch_merchant_documents,
    fetch_merchant_received_reviews,
    fetch_my_reports,
    fetch_my_reviews,
    fetch_report_evidence_binary,
    fetch_shop_reviews,
    moderate_offer,
    normalize_mime_type,
    reactivate_account,
    reject_merchant,
    resolve_date_check_media_url,
    resolve_report,
    submit_report,
    submit_review,
    suspend_account,
)

logger = logging.getLogger(__name__)

_MAX_PAGE_DIGITS = 9
_REVIEWS_PAGE_LIMIT = 10
_MAX_FRIENDLY_ERROR_LEN = 300
_POST_ONLY_ACTION_SUFFIXES = (
    '/approve/',
    '/reject/',
    '/moderate/',
    '/decide/',
    '/resolve/',
    '/delete/',
    '/suspend/',
    '/reactivate/',
)


def _safe_int(value: Any, default: int, *, minimum: int = 0) -> int:
    """Parse an integer value safely without raising on malformed upstream data."""
    if isinstance(value, bool) or value is None:
        return default
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return default
    return parsed if parsed >= minimum else default


def _safe_upstream_id(value: Any) -> str:
    """Return a validated ID string for links/actions, or '' if invalid/empty."""
    try:
        return _normalize_id(value, 'id')
    except ValueError:
        return ''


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


def _sanitize_error_message(raw_message: Any, max_len: int = _MAX_FRIENDLY_ERROR_LEN) -> str:
    if not isinstance(raw_message, str):
        return ''
    # Replace ASCII control characters (CR, LF, TAB, NUL, DEL) with spaces and collapse runs.
    cleaned = ' '.join(
        ''.join(ch if (' ' <= ch != '\x7f') else ' ' for ch in raw_message).split()
    ).strip()
    if not cleaned:
        return ''
    if len(cleaned) > max_len:
        return cleaned[: max_len - 1].rstrip() + '…'
    return cleaned


def _friendly_ms4_error(exc: ApiClientError, fallback: str) -> str:
    """Map an ApiClientError to a safe, bounded French user-facing error message."""
    if exc.code == 'SERVICE_UNAVAILABLE':
        return 'Le service Confiance & Modération (MS4) est temporairement indisponible.'
    if exc.code == 'GATEWAY_TIMEOUT':
        return 'Le service MS4 met trop de temps à répondre. Veuillez réessayer.'
    if exc.code == 'BAD_GATEWAY':
        return 'Réponse inattendue reçue du service MS4.'
    if exc.status_code in {400, 403, 404, 409, 413, 429} and exc.message:
        sanitized = _sanitize_error_message(exc.message)
        if sanitized:
            return sanitized
    return fallback


def _safe_post_redirect_target(request, raw_target: str | None, *, default: str) -> str:
    candidate = get_safe_redirect_url(request, raw_target, default=default)
    path_only = candidate.split('?', 1)[0].split('#', 1)[0]
    if any(path_only.endswith(suffix) for suffix in _POST_ONLY_ACTION_SUFFIXES):
        return default
    return candidate


def _redirect_if_session_expired(
    request,
    exc: ApiClientError,
    *,
    next_url: str | None = None,
):
    if exc.status_code != 401:
        return None
    clear_session_auth(request)
    messages.warning(request, 'Votre session a expiré. Veuillez vous reconnecter.')
    login_url = reverse('accounts:login')
    safe_next = (
        _safe_post_redirect_target(request, next_url, default=reverse('trust:index'))
        if next_url is not None
        else request.get_full_path()
    )
    query = urlencode({'next': safe_next})
    return redirect(f'{login_url}?{query}')


def _validate_shop_id_or_404(shop_id: str) -> str:
    try:
        return _normalize_id(shop_id, 'shopId')
    except ValueError as exc:
        raise Http404('Boutique introuvable.') from exc


def _format_review_item(review: dict[str, Any]) -> dict[str, Any]:
    return {
        'id': _safe_upstream_id(review.get('id')),
        'shop_id': _safe_upstream_id(review.get('shopId')),
        'offer_id': _safe_upstream_id(review.get('offerId')),
        'reservation_id': _safe_upstream_id(review.get('reservationId')),
        'rating': review.get('rating'),
        'formatted_rating': format_rating(review.get('rating')),
        'comment': review.get('comment') or '',
        'display_name': review.get('displayName') or 'Client FORSA',
        'formatted_date': format_datetime_algiers(review.get('createdAt')),
    }


def _format_report_item(report: dict[str, Any]) -> dict[str, Any]:
    status_code = str(report.get('status') or '').upper()
    return {
        'id': _safe_upstream_id(report.get('id')),
        'shop_id': _safe_upstream_id(report.get('shopId')),
        'offer_id': _safe_upstream_id(report.get('offerId')),
        'reservation_id': _safe_upstream_id(report.get('reservationId')),
        'reason': report.get('reason', ''),
        'reason_label': format_report_reason(report.get('reason')),
        'description': report.get('description') or '',
        'status': status_code,
        'status_label': format_report_status(status_code),
        'has_photo': bool(report.get('photoUrl')),
        'resolution_note': report.get('resolutionNote') or '',
        'formatted_date': format_datetime_algiers(report.get('createdAt')),
        'formatted_resolved_at': format_datetime_algiers(report.get('resolvedAt')),
    }


@require_GET
def home(request):
    """MS4 Trust & Moderation entry page."""
    return render(request, 'core/home.html')


@require_GET
def index(request):
    """MS4 Trust hub linking to customer and merchant Trust pages."""
    user = get_session_user(request) or {}
    role = str(user.get('role') or '').upper()
    return render(
        request,
        'trust/index.html',
        {
            'lookup_form': ShopLookupForm(),
            'user_role': role,
        },
    )


@require_GET
def shop_lookup(request):
    """Shop ID lookup page redirecting valid submissions to shop reviews."""
    if 'shopId' in request.GET:
        form = ShopLookupForm(data=request.GET)
        if form.is_valid():
            return redirect('trust:shop_reviews', shop_id=form.cleaned_data['shopId'])
    else:
        form = ShopLookupForm()

    return render(
        request,
        'trust/shop_lookup.html',
        {'form': form},
    )


@require_GET
def shop_reviews(request, shop_id: str):
    """Public shop reviews and rating summary page (`GET /api/reviews`)."""
    normalized_shop = _validate_shop_id_or_404(shop_id)
    requested_page = _parse_page_param(request.GET.get('page'))

    reviews: list[dict[str, Any]] = []
    summary: dict[str, Any] = {'shopId': normalized_shop, 'averageRating': 0, 'totalReviews': 0}
    pagination: dict[str, Any] | None = None
    api_error: str | None = None

    try:
        payload = fetch_shop_reviews(
            normalized_shop,
            page=requested_page,
            limit=_REVIEWS_PAGE_LIMIT,
            request=None,
        )
        raw_reviews = payload.get('reviews') if isinstance(payload.get('reviews'), list) else []
        reviews = [_format_review_item(item) for item in raw_reviews if isinstance(item, dict)]
        if isinstance(payload.get('summary'), dict):
            summary = payload['summary']
        if isinstance(payload.get('pagination'), dict):
            pagination = payload['pagination']
    except ApiClientError as exc:
        logger.warning('MS4 fetch_shop_reviews(%s) failed (%s): %s', normalized_shop, exc.code, exc.message)
        api_error = _friendly_ms4_error(exc, 'Impossible de charger les avis de cette boutique.')

    current_page = (
        _safe_int(pagination.get('page'), requested_page, minimum=1)
        if pagination
        else requested_page
    )
    total_pages = (
        _safe_int(pagination.get('totalPages'), 1, minimum=1)
        if pagination
        else 1
    )
    total_reviews = _safe_int(summary.get('totalReviews'), 0, minimum=0)

    user = get_session_user(request) or {}
    role = str(user.get('role') or '').upper()
    show_customer_actions = not role or role == 'CUSTOMER'

    return render(
        request,
        'trust/shop_reviews.html',
        {
            'shop_id': normalized_shop,
            'reviews': reviews,
            'formatted_average': format_rating(summary.get('averageRating', 0)),
            'total_reviews': total_reviews,
            'pagination': pagination,
            'current_page': current_page,
            'total_pages': total_pages,
            'has_prev': current_page > 1,
            'has_next': current_page < total_pages,
            'prev_page': current_page - 1,
            'next_page': current_page + 1,
            'api_error': api_error,
            'show_customer_actions': show_customer_actions,
        },
    )


@role_required('CUSTOMER')
@require_http_methods(['GET', 'POST'])
def shop_eligibility(request, shop_id: str):
    """Customer eligibility status, verified review form, and anomaly report form."""
    normalized_shop = _validate_shop_id_or_404(shop_id)

    try:
        eligibility = check_review_eligibility(request, normalized_shop)
        eligibility_error: str | None = None
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning(
            'MS4 check_review_eligibility(%s) failed (%s): %s',
            normalized_shop,
            exc.code,
            exc.message,
        )
        eligibility = None
        eligibility_error = _friendly_ms4_error(
            exc,
            "Impossible de vérifier votre éligibilité pour cette boutique.",
        )

    raw_eligible_ids = (
        list(eligibility.get('eligibleReservationIds') or [])
        if isinstance(eligibility, dict)
        else []
    )
    eligible_ids = [safe_id for raw in raw_eligible_ids if (safe_id := _safe_upstream_id(raw))]
    can_review = bool(eligibility and eligibility.get('canReview'))
    can_report = bool(eligibility and eligibility.get('canReport'))

    default_reservation_id = eligible_ids[0] if eligible_ids else ''
    review_form = ReviewCreateForm(
        initial={'shopId': normalized_shop, 'reservationId': default_reservation_id}
    )
    report_form = ReportCreateForm(initial={'shopId': normalized_shop})
    review_error: str | None = None
    report_error: str | None = None

    if request.method == 'POST':
        form_type = str(request.POST.get('form_type') or '').strip()
        post_data = request.POST.copy()
        submitted_shop = str(post_data.get('shopId') or '').strip()

        if eligibility is None:
            messages.error(
                request,
                eligibility_error or "Éligibilité indisponible, action impossible.",
            )
        elif submitted_shop and submitted_shop != normalized_shop:
            messages.error(request, 'Identifiant de boutique incohérent.')
        elif form_type == 'review':
            post_data['shopId'] = normalized_shop
            review_form = ReviewCreateForm(data=post_data)
            if not can_review:
                review_error = (
                    "Vous devez disposer d'un retrait validé sans avis existant pour publier un avis."
                )
            elif review_form.is_valid():
                chosen_reservation = review_form.cleaned_data.get('reservationId') or default_reservation_id
                if eligible_ids and chosen_reservation not in eligible_ids:
                    review_form.add_error(
                        'reservationId',
                        'La réservation sélectionnée ne figure pas parmi vos retraits éligibles.',
                    )
                else:
                    try:
                        submit_review(
                            request,
                            shop_id=normalized_shop,
                            rating=review_form.cleaned_data['rating'],
                            comment=review_form.cleaned_data.get('comment'),
                            offer_id=review_form.cleaned_data.get('offerId'),
                            reservation_id=chosen_reservation or None,
                        )
                        messages.success(request, 'Merci ! Votre avis vérifié a été publié.')
                        return redirect('trust:shop_reviews', shop_id=normalized_shop)
                    except ApiClientError as exc:
                        expired_redirect = _redirect_if_session_expired(
                            request,
                            exc,
                            next_url=reverse(
                                'trust:shop_eligibility',
                                kwargs={'shop_id': normalized_shop},
                            ),
                        )
                        if expired_redirect is not None:
                            return expired_redirect
                        logger.warning(
                            'MS4 submit_review(%s) failed (%s): %s',
                            normalized_shop,
                            exc.code,
                            exc.message,
                        )
                        review_error = _friendly_ms4_error(
                            exc,
                            'Impossible de publier votre avis pour le moment.',
                        )
        elif form_type == 'report':
            post_data['shopId'] = normalized_shop
            report_form = ReportCreateForm(data=post_data, files=request.FILES)
            if not can_report:
                report_error = (
                    'Vous avez déjà un signalement ouvert ou aucun retrait validé pour cette boutique.'
                )
            elif report_form.is_valid():
                try:
                    result = submit_report(
                        request,
                        shop_id=normalized_shop,
                        reason=report_form.cleaned_data['reason'],
                        description=report_form.cleaned_data['description'],
                        offer_id=report_form.cleaned_data.get('offerId'),
                        reservation_id=report_form.cleaned_data.get('reservationId'),
                        photo=report_form.cleaned_data.get('photo'),
                    )
                    if result.get('merchantAutoSuspended'):
                        messages.warning(
                            request,
                            'Votre signalement a été enregistré. Le seuil critique a été atteint : la boutique a été suspendue automatiquement.',
                        )
                    else:
                        messages.success(request, 'Votre signalement a bien été enregistré.')
                    return redirect('trust:my_activity')
                except ApiClientError as exc:
                    expired_redirect = _redirect_if_session_expired(
                        request,
                        exc,
                        next_url=reverse(
                            'trust:shop_eligibility',
                            kwargs={'shop_id': normalized_shop},
                        ),
                    )
                    if expired_redirect is not None:
                        return expired_redirect
                    logger.warning(
                        'MS4 submit_report(%s) failed (%s): %s',
                        normalized_shop,
                        exc.code,
                        exc.message,
                    )
                    report_error = _friendly_ms4_error(
                        exc,
                        "Impossible d'enregistrer votre signalement pour le moment.",
                    )
        else:
            messages.error(request, 'Action demandée non reconnue.')

    return render(
        request,
        'trust/shop_eligibility.html',
        {
            'shop_id': normalized_shop,
            'eligibility': eligibility,
            'eligibility_error': eligibility_error,
            'eligible_ids': eligible_ids,
            'can_review': can_review,
            'can_report': can_report,
            'review_form': review_form,
            'report_form': report_form,
            'review_error': review_error,
            'report_error': report_error,
        },
    )


@role_required('CUSTOMER')
@require_GET
def my_activity(request):
    """Authenticated customer's own published reviews and anomaly reports."""
    reviews: list[dict[str, Any]] = []
    reports: list[dict[str, Any]] = []
    reviews_error: str | None = None
    reports_error: str | None = None

    try:
        reviews_payload = fetch_my_reviews(request)
        raw_reviews = (
            reviews_payload.get('reviews')
            if isinstance(reviews_payload.get('reviews'), list)
            else []
        )
        reviews = [_format_review_item(item) for item in raw_reviews if isinstance(item, dict)]
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 fetch_my_reviews failed (%s): %s', exc.code, exc.message)
        reviews_error = _friendly_ms4_error(exc, 'Impossible de charger vos avis.')

    try:
        reports_payload = fetch_my_reports(request)
        raw_reports = (
            reports_payload.get('reports')
            if isinstance(reports_payload.get('reports'), list)
            else []
        )
        reports = [_format_report_item(item) for item in raw_reports if isinstance(item, dict)]
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 fetch_my_reports failed (%s): %s', exc.code, exc.message)
        reports_error = _friendly_ms4_error(exc, 'Impossible de charger vos signalements.')

    return render(
        request,
        'trust/my_activity.html',
        {
            'reviews': reviews,
            'reports': reports,
            'reviews_error': reviews_error,
            'reports_error': reports_error,
        },
    )


@approved_merchant_required
@require_GET
def merchant_reviews(request):
    """Approved merchant's received reviews and star breakdown (own shop only)."""
    reviews: list[dict[str, Any]] = []
    summary: dict[str, Any] = {'shopId': '', 'averageRating': 0, 'totalReviews': 0}
    breakdown: list[dict[str, Any]] = []
    api_error: str | None = None

    try:
        # Never forward query-supplied shopId for a merchant: MS4 resolves ownership from JWT.
        payload = fetch_merchant_received_reviews(request, shop_id=None)
        raw_reviews = payload.get('reviews') if isinstance(payload.get('reviews'), list) else []
        reviews = [_format_review_item(item) for item in raw_reviews if isinstance(item, dict)]
        if isinstance(payload.get('summary'), dict):
            summary = payload['summary']

        total = _safe_int(summary.get('totalReviews'), 0, minimum=0)
        raw_breakdown = (
            payload.get('breakdown') if isinstance(payload.get('breakdown'), list) else []
        )
        for row in raw_breakdown:
            if not isinstance(row, dict):
                continue
            count = _safe_int(row.get('count'), 0, minimum=0)
            pct = min(100, max(0, round((count / total) * 100))) if total > 0 else 0
            breakdown.append(
                {
                    'stars': row.get('stars'),
                    'count': count,
                    'percent': pct,
                }
            )
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 fetch_merchant_received_reviews failed (%s): %s', exc.code, exc.message)
        api_error = _friendly_ms4_error(
            exc,
            'Impossible de charger les avis reçus pour votre boutique.',
        )

    return render(
        request,
        'trust/merchant_reviews.html',
        {
            'shop_id': summary.get('shopId', ''),
            'formatted_average': format_rating(summary.get('averageRating', 0)),
            'total_reviews': _safe_int(summary.get('totalReviews'), 0, minimum=0),
            'breakdown': breakdown,
            'reviews': reviews,
            'api_error': api_error,
        },
    )


# ─── Admin Trust & Moderation Console (Step 5) ────────────────────────────────

_ADMIN_PAGE_LIMIT = 20
_ALGIERS_TZ = ZoneInfo('Africa/Algiers')
_ISO_DATE_PREFIX_LEN = 10


def _validate_id_or_404(raw_id: str, field_name: str, not_found_message: str) -> str:
    try:
        return _normalize_id(raw_id, field_name)
    except ValueError as exc:
        raise Http404(not_found_message) from exc


def _validate_filename_or_404(raw_filename: str) -> str:
    try:
        return _normalize_filename(raw_filename)
    except ValueError as exc:
        raise Http404('Fichier introuvable.') from exc


def _algiers_today_iso() -> str:
    return datetime.now(_ALGIERS_TZ).strftime('%Y-%m-%d')


def _is_iso_date_past(raw_date: Any, today_iso: str) -> bool:
    if not isinstance(raw_date, str):
        return False
    candidate = raw_date.strip()[:_ISO_DATE_PREFIX_LEN]
    if len(candidate) != 10 or candidate[4] != '-' or candidate[7] != '-':
        return False
    return candidate < today_iso


def _pagination_context(
    pagination: dict[str, Any] | None,
    requested_page: int,
    *,
    extra_params: dict[str, str] | None = None,
) -> dict[str, Any]:
    current_page = (
        _safe_int(pagination.get('page'), requested_page, minimum=1)
        if pagination
        else requested_page
    )
    total_pages = (
        _safe_int(pagination.get('totalPages'), 1, minimum=1)
        if pagination
        else 1
    )
    total = _safe_int(pagination.get('total'), 0, minimum=0) if pagination else 0
    base = {k: v for k, v in (extra_params or {}).items() if v}

    def _query(page_num: int) -> str:
        params = dict(base)
        params['page'] = str(page_num)
        return urlencode(params)

    has_prev = current_page > 1
    has_next = current_page < total_pages
    return {
        'current_page': current_page,
        'total_pages': total_pages,
        'total_items': total,
        'has_prev': has_prev,
        'has_next': has_next,
        'prev_query': _query(current_page - 1) if has_prev else '',
        'next_query': _query(current_page + 1) if has_next else '',
    }


def _extract_doc_filename(doc: dict[str, Any]) -> str | None:
    for candidate in (doc.get('filename'), os.path.basename(str(doc.get('fileUrl') or ''))):
        if not candidate:
            continue
        try:
            return _normalize_filename(str(candidate))
        except ValueError:
            continue
    return None


def _extract_report_evidence_filename(photo_url: Any) -> str | None:
    if not isinstance(photo_url, str):
        return None
    raw = photo_url.strip()
    prefix = '/api/reports/evidence/'
    if raw.startswith(prefix):
        raw = raw[len(prefix):]
    else:
        raw = os.path.basename(raw)
    try:
        return _normalize_filename(raw)
    except ValueError:
        return None


def _format_audit_log_item(log: dict[str, Any]) -> dict[str, Any]:
    return {
        'id': log.get('id', ''),
        'actor_id': log.get('actorId') or '—',
        'actor_role': log.get('actorRole') or '—',
        'action': log.get('action') or '—',
        'target_type': log.get('targetType') or '—',
        'target_id': log.get('targetId') or '—',
        'reason': log.get('reason') or '',
        'metadata': log.get('metadata'),
        'formatted_date': format_datetime_algiers(log.get('createdAt')),
    }


def _format_date_check_row(item: dict[str, Any], today_iso: str) -> dict[str, Any]:
    status_code = str(item.get('status') or '').upper()
    result_code = str(item.get('result') or '').upper()
    typed_raw = item.get('typedDate')
    extracted_raw = item.get('extractedDate')
    is_expired = (
        result_code == 'EXPIRED_DATE'
        or _is_iso_date_past(typed_raw, today_iso)
        or _is_iso_date_past(extracted_raw, today_iso)
    )
    safe_id = _safe_upstream_id(item.get('id'))
    safe_offer_id = _safe_upstream_id(item.get('offerId'))
    safe_shop_id = _safe_upstream_id(item.get('shopId'))
    can_approve = status_code == 'MANUAL_REVIEW' and not is_expired
    can_reject = status_code in {'MANUAL_REVIEW', 'PENDING'}
    return {
        'id': safe_id,
        'offer_id': safe_offer_id,
        'shop_id': safe_shop_id,
        'title': item.get('title') or '',
        'typed_date': format_date_algiers(typed_raw),
        'typed_date_raw': typed_raw or '',
        'extracted_date': format_date_algiers(extracted_raw),
        'extracted_date_raw': extracted_raw or '',
        'raw_ocr_text': item.get('rawOcrText') or '',
        'confidence_label': format_confidence(item.get('confidence')),
        'result': result_code,
        'result_label': format_date_check_result(result_code),
        'status': status_code,
        'status_label': format_date_check_status(status_code),
        'is_expired': is_expired,
        'can_approve': can_approve,
        'can_reject': can_reject,
        'decided_by': item.get('decidedBy') or '',
        'decision_note': item.get('decisionNote') or '',
        'formatted_decided_at': format_datetime_algiers(item.get('decidedAt')),
        'formatted_created_at': format_datetime_algiers(item.get('createdAt')),
        'resolved_photo_url': resolve_date_check_media_url(item.get('photoUrl')),
        'has_raw_photo': bool(item.get('photoUrl')),
    }


def _build_merchant_detail_context(
    request,
    shop_id: str,
    *,
    reject_form: MerchantRejectForm | None = None,
    suspend_form: SuspendAccountForm | None = None,
):
    details: dict[str, Any] | None = None
    docs_payload: dict[str, Any] | None = None
    api_error: str | None = None
    docs_error: str | None = None

    try:
        details = fetch_merchant_details(request, shop_id)
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return None, expired_redirect
        logger.warning('MS4 fetch_merchant_details(%s) failed (%s): %s', shop_id, exc.code, exc.message)
        api_error = _friendly_ms4_error(exc, 'Impossible de charger le dossier commerçant.')

    if details is not None:
        try:
            docs_payload = fetch_merchant_documents(request, shop_id)
        except ApiClientError as exc:
            expired_redirect = _redirect_if_session_expired(request, exc)
            if expired_redirect is not None:
                return None, expired_redirect
            logger.warning(
                'MS4 fetch_merchant_documents(%s) failed (%s): %s',
                shop_id,
                exc.code,
                exc.message,
            )
            docs_error = _friendly_ms4_error(
                exc,
                'Impossible de récupérer les justificatifs auprès de MS1/MS4.',
            )

    merchant = details.get('merchant') if isinstance(details, dict) else None
    is_suspended = bool(
        merchant
        and (merchant.get('suspendedAt') or str(merchant.get('status') or '').upper() == 'SUSPENDED')
    )
    effective_status = (
        'SUSPENDED'
        if is_suspended
        else str((merchant or {}).get('status') or '').upper()
    )
    documents = []
    if isinstance(docs_payload, dict) and isinstance(docs_payload.get('documents'), list):
        for raw_doc in docs_payload['documents']:
            if not isinstance(raw_doc, dict):
                continue
            safe_file = _extract_doc_filename(raw_doc)
            documents.append(
                {
                    'type': raw_doc.get('type') or 'DOCUMENT',
                    'original_name': raw_doc.get('originalName') or safe_file or 'Document',
                    'filename': safe_file,
                }
            )

    rating = details.get('rating') if isinstance(details, dict) and isinstance(details.get('rating'), dict) else {}
    reports = [
        _format_report_item(r)
        for r in (details.get('reports') or [] if isinstance(details, dict) else [])
        if isinstance(r, dict)
    ]
    sanctions = [
        {
            'id': s.get('id', ''),
            'type': s.get('type', ''),
            'type_label': format_sanction_type(s.get('type')),
            'reason': s.get('reason') or '',
            'active': bool(s.get('active')),
            'issued_by': s.get('issuedBy') or '',
            'formatted_created_at': format_datetime_algiers(s.get('createdAt')),
            'formatted_lifted_at': format_datetime_algiers(s.get('liftedAt')),
        }
        for s in (details.get('sanctions') or [] if isinstance(details, dict) else [])
        if isinstance(s, dict)
    ]
    logs = [
        _format_audit_log_item(item)
        for item in (details.get('logs') or [] if isinstance(details, dict) else [])
        if isinstance(item, dict)
    ]

    context = {
        'shop_id': shop_id,
        'merchant': merchant,
        'effective_status': effective_status,
        'effective_status_label': format_verification_status(effective_status),
        'is_suspended': is_suspended,
        'can_decide': bool(merchant and not is_suspended and effective_status == 'PENDING'),
        'formatted_created_at': format_datetime_algiers((merchant or {}).get('createdAt')),
        'formatted_decided_at': format_datetime_algiers((merchant or {}).get('decidedAt')),
        'formatted_suspended_at': format_datetime_algiers((merchant or {}).get('suspendedAt')),
        'distinct_reports_count': _safe_int((merchant or {}).get('distinctReportsCount'), 0),
        'suspension_threshold': _safe_int((merchant or {}).get('suspensionThreshold'), 5, minimum=1),
        'formatted_average': format_rating(rating.get('averageRating', 0)),
        'total_reviews': _safe_int(rating.get('totalReviews'), 0),
        'docs_source': (docs_payload or {}).get('source', ''),
        'documents': documents,
        'docs_error': docs_error,
        'reports': reports,
        'sanctions': sanctions,
        'logs': logs,
        'reject_form': reject_form or MerchantRejectForm(),
        'suspend_form': suspend_form or SuspendAccountForm(initial={'targetType': 'SHOP'}),
        'api_error': api_error,
    }
    return context, None


@role_required('ADMIN')
@require_GET
def admin_dashboard(request):
    """MS4 Admin moderation overview KPIs and recent audit entries."""
    kpis: dict[str, Any] = {}
    shop_report_counts: list[dict[str, Any]] = []
    recent_logs: list[dict[str, Any]] = []
    api_error: str | None = None

    try:
        payload = fetch_admin_dashboard(request)
        raw_kpis = payload.get('kpis')
        if isinstance(raw_kpis, dict):
            kpis = {
                'pending_merchants': _safe_int(raw_kpis.get('pendingMerchants'), 0),
                'approved_merchants': _safe_int(raw_kpis.get('approvedMerchants'), 0),
                'suspended_merchants': _safe_int(raw_kpis.get('suspendedMerchants'), 0),
                'open_reports': _safe_int(raw_kpis.get('openReports'), 0),
                'manual_date_checks': _safe_int(raw_kpis.get('manualDateChecks'), 0),
                'total_reviews': _safe_int(raw_kpis.get('totalReviews'), 0),
                'suspension_threshold': _safe_int(raw_kpis.get('suspensionThreshold'), 5, minimum=1),
            }
        raw_groups = payload.get('shopReportCounts')
        if isinstance(raw_groups, list):
            for group in raw_groups:
                if not isinstance(group, dict):
                    continue
                safe_shop_id = _safe_upstream_id(group.get('shopId'))
                if safe_shop_id:
                    shop_report_counts.append(
                        {
                            'shop_id': safe_shop_id,
                            'count': _safe_int(group.get('distinctReportsCount'), 0),
                        }
                    )
        raw_logs = payload.get('recentLogs')
        if isinstance(raw_logs, list):
            recent_logs = [_format_audit_log_item(item) for item in raw_logs if isinstance(item, dict)]
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 fetch_admin_dashboard failed (%s): %s', exc.code, exc.message)
        api_error = _friendly_ms4_error(
            exc,
            'Impossible de charger le tableau de bord de modération.',
        )

    return render(
        request,
        'trust/admin_dashboard.html',
        {
            'kpis': kpis,
            'shop_report_counts': shop_report_counts,
            'recent_logs': recent_logs,
            'api_error': api_error,
        },
    )


@role_required('ADMIN')
@require_GET
def admin_merchants(request):
    """Paginated merchant verification dossiers list with status filter."""
    requested_page = _parse_page_param(request.GET.get('page'))
    raw_status = str(request.GET.get('status') or 'all').strip()
    normalized_status = 'all' if raw_status.lower() == 'all' else raw_status.upper()
    if normalized_status not in MERCHANT_LIST_STATUSES:
        normalized_status = 'all'

    merchants: list[dict[str, Any]] = []
    pagination: dict[str, Any] | None = None
    api_error: str | None = None

    try:
        payload = fetch_admin_merchants(
            request,
            status=normalized_status,
            page=requested_page,
            limit=_ADMIN_PAGE_LIMIT,
        )
        raw_list = payload.get('merchants') if isinstance(payload.get('merchants'), list) else []
        for item in raw_list:
            if not isinstance(item, dict):
                continue
            is_suspended = bool(
                item.get('isSuspended')
                or item.get('suspendedAt')
                or str(item.get('status') or '').upper() == 'SUSPENDED'
            )
            eff_status = 'SUSPENDED' if is_suspended else str(item.get('status') or '').upper()
            safe_shop_id = _safe_upstream_id(item.get('shopId'))
            merchants.append(
                {
                    'shop_id': safe_shop_id,
                    'user_id': _safe_upstream_id(item.get('userId')) or str(item.get('userId') or ''),
                    'shop_name': item.get('shopName') or safe_shop_id or 'Boutique',
                    'status': eff_status,
                    'status_label': format_verification_status(eff_status),
                    'is_suspended': is_suspended,
                    'documents_count': _safe_int(item.get('documentsCount'), 0),
                    'distinct_reports_count': _safe_int(item.get('distinctReportsCount'), 0),
                    'suspension_threshold': _safe_int(item.get('suspensionThreshold'), 5, minimum=1),
                    'formatted_created_at': format_datetime_algiers(item.get('createdAt')),
                }
            )
        if isinstance(payload.get('pagination'), dict):
            pagination = payload['pagination']
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 fetch_admin_merchants failed (%s): %s', exc.code, exc.message)
        api_error = _friendly_ms4_error(exc, 'Impossible de charger les dossiers commerçants.')

    return render(
        request,
        'trust/admin_merchants.html',
        {
            'merchants': merchants,
            'current_status': normalized_status,
            'status_choices': (
                ('all', 'Tous'),
                ('PENDING', 'En attente'),
                ('APPROVED', 'Approuvées'),
                ('SUSPENDED', 'Suspendues'),
                ('REJECTED', 'Rejetées'),
            ),
            'api_error': api_error,
            **_pagination_context(
                pagination,
                requested_page,
                extra_params={'status': normalized_status},
            ),
        },
    )


@role_required('ADMIN')
@require_GET
def admin_merchant_detail(request, shop_id: str):
    """Single merchant verification dossier, documents, sanctions, and actions."""
    normalized_shop = _validate_id_or_404(shop_id, 'shopId', 'Boutique introuvable.')
    context, early_response = _build_merchant_detail_context(request, normalized_shop)
    if early_response is not None:
        return early_response
    return render(request, 'trust/admin_merchant_detail.html', context)


def _build_binary_http_response(
    binary: BinaryFileResponse,
    *,
    allowed_inline_types: frozenset[str],
    force_attachment: bool = False,
) -> HttpResponse:
    normalized_mime = normalize_mime_type(binary.content_type)
    if normalized_mime in allowed_inline_types:
        safe_content_type = normalized_mime
        disposition_mode = 'attachment' if force_attachment else 'inline'
    else:
        safe_content_type = 'application/octet-stream'
        disposition_mode = 'attachment'

    response = HttpResponse(
        binary.content,
        status=binary.status_code,
        content_type=safe_content_type,
    )
    response['Content-Disposition'] = f'{disposition_mode}; filename="{binary.filename}"'
    response['X-Content-Type-Options'] = 'nosniff'
    return response


def _build_binary_error_response(exc: ApiClientError, fallback: str) -> HttpResponse:
    response = HttpResponse(
        _friendly_ms4_error(exc, fallback),
        status=exc.status_code if exc.status_code in {403, 502, 503, 504} else 502,
        content_type='text/plain; charset=utf-8',
    )
    response['X-Content-Type-Options'] = 'nosniff'
    return response


@role_required('ADMIN')
@require_GET
def admin_merchant_document(request, shop_id: str, filename: str):
    """Securely proxy a merchant legal document binary from MS4."""
    normalized_shop = _validate_id_or_404(shop_id, 'shopId', 'Boutique introuvable.')
    normalized_file = _validate_filename_or_404(filename)

    try:
        binary = fetch_merchant_document_binary(request, normalized_shop, normalized_file)
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        if exc.status_code == 404:
            raise Http404('Document introuvable.') from exc
        return _build_binary_error_response(exc, 'Impossible de télécharger ce document.')

    return _build_binary_http_response(
        binary,
        allowed_inline_types=SAFE_INLINE_DOCUMENT_CONTENT_TYPES,
        force_attachment=(request.GET.get('download') == '1'),
    )


@role_required('ADMIN')
@require_POST
def admin_merchant_approve(request, shop_id: str):
    """Approve a pending merchant verification dossier."""
    normalized_shop = _validate_id_or_404(shop_id, 'shopId', 'Boutique introuvable.')
    detail_url = reverse('trust:admin_merchant_detail', kwargs={'shop_id': normalized_shop})
    try:
        approve_merchant(request, normalized_shop)
        messages.success(request, f'Le dossier commerçant {normalized_shop} a été approuvé.')
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc, next_url=detail_url)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 approve_merchant(%s) failed (%s): %s', normalized_shop, exc.code, exc.message)
        messages.error(request, _friendly_ms4_error(exc, "Impossible d'approuver ce dossier."))

    return redirect(detail_url)


@role_required('ADMIN')
@require_POST
def admin_merchant_reject(request, shop_id: str):
    """Reject a pending merchant verification dossier with a validated reason."""
    normalized_shop = _validate_id_or_404(shop_id, 'shopId', 'Boutique introuvable.')
    detail_url = reverse('trust:admin_merchant_detail', kwargs={'shop_id': normalized_shop})
    form = MerchantRejectForm(data=request.POST)
    if not form.is_valid():
        context, early_response = _build_merchant_detail_context(
            request,
            normalized_shop,
            reject_form=form,
        )
        if early_response is not None:
            return early_response
        return render(request, 'trust/admin_merchant_detail.html', context)

    try:
        reject_merchant(request, normalized_shop, reason=form.cleaned_data['reason'])
        messages.success(request, f'Le dossier commerçant {normalized_shop} a été rejeté.')
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc, next_url=detail_url)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 reject_merchant(%s) failed (%s): %s', normalized_shop, exc.code, exc.message)
        messages.error(request, _friendly_ms4_error(exc, 'Impossible de rejeter ce dossier.'))

    return redirect(detail_url)


@role_required('ADMIN')
@require_GET
def admin_offers(request):
    """Admin offer moderation queue (backed by MS4 DateCheck records)."""
    requested_page = _parse_page_param(request.GET.get('page'))
    today_iso = _algiers_today_iso()
    offers: list[dict[str, Any]] = []
    pagination: dict[str, Any] | None = None
    api_error: str | None = None

    try:
        payload = fetch_admin_offers(request, page=requested_page, limit=_ADMIN_PAGE_LIMIT)
        raw_offers = payload.get('offers') if isinstance(payload.get('offers'), list) else []
        offers = [_format_date_check_row(item, today_iso) for item in raw_offers if isinstance(item, dict)]
        if isinstance(payload.get('pagination'), dict):
            pagination = payload['pagination']
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 fetch_admin_offers failed (%s): %s', exc.code, exc.message)
        api_error = _friendly_ms4_error(exc, 'Impossible de charger les offres à modérer.')

    return render(
        request,
        'trust/admin_offers.html',
        {
            'offers': offers,
            'api_error': api_error,
            **_pagination_context(pagination, requested_page),
        },
    )


@role_required('ADMIN')
@require_POST
def admin_offer_moderate(request, offer_id: str):
    """Moderate an offer via ``POST /api/admin/offers/:id/moderate``."""
    normalized_id = _validate_id_or_404(offer_id, 'offerId', 'Offre introuvable.')
    next_url = _safe_post_redirect_target(
        request,
        request.POST.get('next'),
        default=reverse('trust:admin_offers'),
    )
    form = OfferModerateForm(data=request.POST)
    if not form.is_valid():
        errors_text = ' '.join(
            msg for err_list in form.errors.values() for msg in err_list
        )
        messages.error(request, errors_text or 'Action de modération invalide.')
        return redirect(next_url)

    try:
        moderate_offer(
            request,
            normalized_id,
            action=form.cleaned_data['action'],
            reason=form.cleaned_data.get('reason'),
        )
        action_label = 'approuvée' if form.cleaned_data['action'] == 'APPROVE' else 'rejetée'
        messages.success(request, f"L'offre {normalized_id} a été {action_label}.")
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc, next_url=next_url)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 moderate_offer(%s) failed (%s): %s', normalized_id, exc.code, exc.message)
        messages.error(request, _friendly_ms4_error(exc, 'Impossible de modérer cette offre.'))

    return redirect(next_url)


@role_required('ADMIN')
@require_GET
def admin_date_checks(request):
    """OCR date verification queue with status filter and MS2 media preview."""
    requested_page = _parse_page_param(request.GET.get('page'))
    normalized_status = str(request.GET.get('status') or 'manual').strip().lower()
    if normalized_status not in DATE_CHECK_LIST_STATUSES:
        normalized_status = 'manual'

    today_iso = _algiers_today_iso()
    date_checks: list[dict[str, Any]] = []
    pagination: dict[str, Any] | None = None
    api_error: str | None = None

    try:
        payload = fetch_date_checks(
            request,
            status=normalized_status,
            page=requested_page,
            limit=_ADMIN_PAGE_LIMIT,
        )
        raw_checks = payload.get('dateChecks') if isinstance(payload.get('dateChecks'), list) else []
        date_checks = [
            _format_date_check_row(item, today_iso) for item in raw_checks if isinstance(item, dict)
        ]
        if isinstance(payload.get('pagination'), dict):
            pagination = payload['pagination']
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 fetch_date_checks failed (%s): %s', exc.code, exc.message)
        api_error = _friendly_ms4_error(
            exc,
            'Impossible de charger les vérifications OCR de dates.',
        )

    return render(
        request,
        'trust/admin_date_checks.html',
        {
            'date_checks': date_checks,
            'current_status': normalized_status,
            'status_choices': (
                ('manual', 'Contrôle manuel'),
                ('pending', 'En attente OCR'),
                ('approved', 'Approuvées'),
                ('rejected', 'Rejetées'),
                ('auto', 'Décision auto'),
                ('all', 'Toutes'),
            ),
            'api_error': api_error,
            **_pagination_context(
                pagination,
                requested_page,
                extra_params={'status': normalized_status},
            ),
        },
    )


@role_required('ADMIN')
@require_POST
def admin_date_check_decide(request, check_id: str):
    """Record an admin OCR date verification decision."""
    normalized_id = _validate_id_or_404(check_id, 'dateCheckId', 'Vérification OCR introuvable.')
    next_url = _safe_post_redirect_target(
        request,
        request.POST.get('next'),
        default=reverse('trust:admin_date_checks'),
    )
    form = DateCheckDecideForm(data=request.POST)
    if not form.is_valid():
        errors_text = ' '.join(
            msg for err_list in form.errors.values() for msg in err_list
        )
        messages.error(request, errors_text or 'Décision OCR invalide.')
        return redirect(next_url)

    try:
        decide_date_check(
            request,
            normalized_id,
            decision=form.cleaned_data['decision'],
            note=form.cleaned_data.get('note'),
        )
        label = 'validée' if form.cleaned_data['decision'] == 'APPROVE' else 'refusée'
        messages.success(request, f'Vérification OCR {normalized_id} {label}.')
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc, next_url=next_url)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 decide_date_check(%s) failed (%s): %s', normalized_id, exc.code, exc.message)
        messages.error(request, _friendly_ms4_error(exc, 'Décision OCR impossible.'))

    return redirect(next_url)


@role_required('ADMIN')
@require_GET
def admin_reports(request):
    """Admin anomaly reports queue with status/shop filters and resolution actions."""
    requested_page = _parse_page_param(request.GET.get('page'))
    raw_status = str(request.GET.get('status') or 'all').strip()
    normalized_status = 'all' if raw_status.lower() == 'all' else raw_status.upper()
    if normalized_status not in REPORT_LIST_STATUSES:
        normalized_status = 'all'

    raw_shop_filter = str(request.GET.get('shopId') or '').strip()
    shop_filter: str | None = None
    shop_filter_error: str | None = None
    if raw_shop_filter:
        try:
            shop_filter = _normalize_id(raw_shop_filter, 'shopId')
        except ValueError:
            shop_filter_error = 'Identifiant de boutique invalide pour le filtre.'

    reports: list[dict[str, Any]] = []
    pagination: dict[str, Any] | None = None
    api_error: str | None = None

    if not shop_filter_error:
        try:
            payload = fetch_admin_reports(
                request,
                status=normalized_status,
                shop_id=shop_filter,
                page=requested_page,
                limit=_ADMIN_PAGE_LIMIT,
            )
            raw_reports = payload.get('reports') if isinstance(payload.get('reports'), list) else []
            for item in raw_reports:
                if not isinstance(item, dict):
                    continue
                formatted = _format_report_item(item)
                count = _safe_int(item.get('distinctReportsCount'), 0)
                threshold = _safe_int(item.get('suspensionThreshold'), 5, minimum=1)
                pct = min(100, round((count / threshold) * 100)) if threshold > 0 else 0
                formatted.update(
                    {
                        'shop_name': item.get('shopName') or formatted['shop_id'],
                        'shop_status': str(item.get('shopStatus') or 'UNKNOWN').upper(),
                        'shop_status_label': format_verification_status(item.get('shopStatus')),
                        'reporter_name': item.get('reporterName') or '',
                        'reporter_email': item.get('reporterEmail') or '',
                        'reporter_id': item.get('reporterId') or '',
                        'resolved_by': item.get('resolvedBy') or '',
                        'distinct_reports_count': count,
                        'suspension_threshold': threshold,
                        'threshold_percent': pct,
                        'evidence_filename': _extract_report_evidence_filename(item.get('photoUrl')),
                        'is_open': formatted['status'] == 'OPEN',
                    }
                )
                reports.append(formatted)
            if isinstance(payload.get('pagination'), dict):
                pagination = payload['pagination']
        except ApiClientError as exc:
            expired_redirect = _redirect_if_session_expired(request, exc)
            if expired_redirect is not None:
                return expired_redirect
            logger.warning('MS4 fetch_admin_reports failed (%s): %s', exc.code, exc.message)
            api_error = _friendly_ms4_error(exc, 'Impossible de charger les signalements.')

    return render(
        request,
        'trust/admin_reports.html',
        {
            'reports': reports,
            'current_status': normalized_status,
            'shop_filter': raw_shop_filter,
            'shop_filter_error': shop_filter_error,
            'status_choices': (
                ('all', 'Tous'),
                ('OPEN', 'Ouverts'),
                ('RESOLVED', 'Résolus'),
                ('DISMISSED', 'Classés sans suite'),
                ('ARCHIVED', 'Archivés'),
            ),
            'resolve_form': ReportResolveForm(),
            'api_error': api_error,
            **_pagination_context(
                pagination,
                requested_page,
                extra_params={
                    'status': normalized_status,
                    'shopId': shop_filter or '',
                },
            ),
        },
    )


@role_required('ADMIN')
@require_GET
def admin_report_evidence(request, filename: str):
    """Securely proxy protected anomaly report evidence from MS4."""
    normalized_file = _validate_filename_or_404(filename)
    try:
        binary = fetch_report_evidence_binary(request, normalized_file)
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        if exc.status_code == 404:
            raise Http404('Preuve introuvable.') from exc
        return _build_binary_error_response(exc, 'Impossible de charger la preuve demandée.')

    return _build_binary_http_response(
        binary,
        allowed_inline_types=SAFE_INLINE_EVIDENCE_CONTENT_TYPES,
        force_attachment=(request.GET.get('download') == '1'),
    )


@role_required('ADMIN')
@require_POST
def admin_report_resolve(request, report_id: str):
    """Resolve or dismiss an OPEN anomaly report."""
    normalized_id = _validate_id_or_404(report_id, 'reportId', 'Signalement introuvable.')
    next_url = _safe_post_redirect_target(
        request,
        request.POST.get('next'),
        default=reverse('trust:admin_reports'),
    )
    form = ReportResolveForm(data=request.POST)
    if not form.is_valid():
        errors_text = ' '.join(
            msg for err_list in form.errors.values() for msg in err_list
        )
        messages.error(request, errors_text or 'Données de résolution invalides.')
        return redirect(next_url)

    try:
        resolve_report(
            request,
            normalized_id,
            status=form.cleaned_data['status'],
            resolution_note=form.cleaned_data.get('resolutionNote'),
        )
        status_label = format_report_status(form.cleaned_data['status']).lower()
        messages.success(request, f'Signalement {normalized_id} marqué comme {status_label}.')
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc, next_url=next_url)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 resolve_report(%s) failed (%s): %s', normalized_id, exc.code, exc.message)
        messages.error(request, _friendly_ms4_error(exc, 'Impossible de traiter ce signalement.'))

    return redirect(next_url)


@role_required('ADMIN')
@require_GET
def admin_reviews(request):
    """Paginated customer reviews moderation view."""
    requested_page = _parse_page_param(request.GET.get('page'))
    raw_shop_filter = str(request.GET.get('shopId') or '').strip()
    shop_filter: str | None = None
    shop_filter_error: str | None = None
    if raw_shop_filter:
        try:
            shop_filter = _normalize_id(raw_shop_filter, 'shopId')
        except ValueError:
            shop_filter_error = 'Identifiant de boutique invalide pour le filtre.'

    reviews: list[dict[str, Any]] = []
    pagination: dict[str, Any] | None = None
    api_error: str | None = None

    if not shop_filter_error:
        try:
            payload = fetch_admin_reviews(
                request,
                shop_id=shop_filter,
                page=requested_page,
                limit=_ADMIN_PAGE_LIMIT,
            )
            raw_reviews = payload.get('reviews') if isinstance(payload.get('reviews'), list) else []
            for item in raw_reviews:
                if not isinstance(item, dict):
                    continue
                formatted = _format_review_item(item)
                formatted['customer_name'] = (
                    item.get('customerName') or item.get('displayName') or item.get('customerId') or 'Client FORSA'
                )
                formatted['customer_id'] = item.get('customerId') or ''
                reviews.append(formatted)
            if isinstance(payload.get('pagination'), dict):
                pagination = payload['pagination']
        except ApiClientError as exc:
            expired_redirect = _redirect_if_session_expired(request, exc)
            if expired_redirect is not None:
                return expired_redirect
            logger.warning('MS4 fetch_admin_reviews failed (%s): %s', exc.code, exc.message)
            api_error = _friendly_ms4_error(exc, 'Impossible de charger les avis clients.')

    return render(
        request,
        'trust/admin_reviews.html',
        {
            'reviews': reviews,
            'shop_filter': raw_shop_filter,
            'shop_filter_error': shop_filter_error,
            'delete_form': ReviewDeleteForm(),
            'api_error': api_error,
            **_pagination_context(
                pagination,
                requested_page,
                extra_params={'shopId': shop_filter or ''},
            ),
        },
    )


@role_required('ADMIN')
@require_POST
def admin_review_delete(request, review_id: str):
    """Delete an inappropriate review with optional audit reason."""
    normalized_id = _validate_id_or_404(review_id, 'reviewId', 'Avis introuvable.')
    next_url = _safe_post_redirect_target(
        request,
        request.POST.get('next'),
        default=reverse('trust:admin_reviews'),
    )
    form = ReviewDeleteForm(data=request.POST)
    if not form.is_valid():
        errors_text = ' '.join(
            msg for err_list in form.errors.values() for msg in err_list
        )
        messages.error(request, errors_text or 'Motif de suppression invalide.')
        return redirect(next_url)

    try:
        res_payload = delete_admin_review(
            request,
            normalized_id,
            reason=form.cleaned_data.get('reason'),
        )
        summary = res_payload.get('summary') if isinstance(res_payload, dict) else None
        if isinstance(summary, dict) and summary.get('shopId'):
            messages.success(
                request,
                f"Avis {normalized_id} supprimé (nouvelle moyenne boutique {summary['shopId']} : {format_rating(summary.get('averageRating', 0))}).",
            )
        else:
            messages.success(request, f'Avis {normalized_id} supprimé.')
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc, next_url=next_url)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 delete_admin_review(%s) failed (%s): %s', normalized_id, exc.code, exc.message)
        messages.error(request, _friendly_ms4_error(exc, "Impossible de supprimer cet avis."))

    return redirect(next_url)


@role_required('ADMIN')
@require_GET
def admin_users(request):
    """Paginated account and merchant sanctions moderation page."""
    requested_page = _parse_page_param(request.GET.get('page'))
    users: list[dict[str, Any]] = []
    pagination: dict[str, Any] | None = None
    api_error: str | None = None

    try:
        payload = fetch_admin_users(request, page=requested_page, limit=_ADMIN_PAGE_LIMIT)
        raw_users = payload.get('users') if isinstance(payload.get('users'), list) else []
        for item in raw_users:
            if not isinstance(item, dict):
                continue
            role = str(item.get('role') or 'CUSTOMER').upper()
            raw_user_id = str(item.get('userId') or '')
            user_id = _safe_upstream_id(raw_user_id)
            shop_id = _safe_upstream_id(item.get('shopId'))
            status_code = str(item.get('status') or '').upper()
            active_sanction = item.get('activeSanction') if isinstance(item.get('activeSanction'), dict) else None
            sanction_target_type = str((active_sanction or {}).get('targetType') or '').upper()

            if active_sanction and sanction_target_type in ACCOUNT_TARGET_TYPES:
                action_target_type = sanction_target_type
                raw_target_id = active_sanction.get('targetId') or (shop_id if action_target_type == 'SHOP' else user_id)
                action_target_id = _safe_upstream_id(raw_target_id)
            elif role == 'MERCHANT' and shop_id:
                action_target_type = 'SHOP'
                action_target_id = shop_id
            else:
                action_target_type = 'ACCOUNT'
                action_target_id = user_id

            is_suspended = bool(status_code == 'SUSPENDED' or active_sanction)
            users.append(
                {
                    'user_id': user_id or raw_user_id,
                    'role': role,
                    'shop_id': shop_id,
                    'name': item.get('name') or 'Utilisateur FORSA',
                    'email': item.get('email') or '',
                    'status': status_code,
                    'status_label': (
                        'Actif'
                        if status_code == 'ACTIVE'
                        else format_verification_status(status_code)
                    ),
                    'is_suspended': is_suspended,
                    'active_sanction': active_sanction,
                    'sanction_type_label': (
                        format_sanction_type(active_sanction.get('type'))
                        if active_sanction
                        else ''
                    ),
                    'action_target_id': action_target_id,
                    'action_target_type': action_target_type,
                }
            )
        if isinstance(payload.get('pagination'), dict):
            pagination = payload['pagination']
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 fetch_admin_users failed (%s): %s', exc.code, exc.message)
        api_error = _friendly_ms4_error(exc, 'Impossible de charger les comptes utilisateurs.')

    return render(
        request,
        'trust/admin_users.html',
        {
            'users': users,
            'suspend_form': SuspendAccountForm(),
            'api_error': api_error,
            **_pagination_context(pagination, requested_page),
        },
    )


@role_required('ADMIN')
@require_POST
def admin_account_suspend(request, target_id: str):
    """Suspend a user account or merchant shop with explicit targetType validation."""
    normalized_id = _validate_id_or_404(target_id, 'targetId', 'Cible introuvable.')
    next_url = _safe_post_redirect_target(
        request,
        request.POST.get('next'),
        default=reverse('trust:admin_users'),
    )
    form = SuspendAccountForm(data=request.POST)
    if not form.is_valid():
        errors_text = ' '.join(
            msg for err_list in form.errors.values() for msg in err_list
        )
        messages.error(request, errors_text or 'Paramètres de suspension invalides.')
        return redirect(next_url)

    target_type = form.cleaned_data.get('targetType') or None
    try:
        res_payload = suspend_account(
            request,
            normalized_id,
            reason=form.cleaned_data['reason'],
            target_type=target_type,
        )
        if res_payload.get('alreadySuspended'):
            messages.info(
                request,
                res_payload.get('message') or f'{normalized_id} était déjà suspendu.',
            )
        else:
            messages.success(
                request,
                res_payload.get('message') or f'{normalized_id} a été suspendu.',
            )
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc, next_url=next_url)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 suspend_account(%s) failed (%s): %s', normalized_id, exc.code, exc.message)
        messages.error(request, _friendly_ms4_error(exc, 'Impossible de suspendre cette cible.'))

    return redirect(next_url)


@role_required('ADMIN')
@require_POST
def admin_account_reactivate(request, target_id: str):
    """Reactivate a suspended user account or merchant shop cleanly."""
    normalized_id = _validate_id_or_404(target_id, 'targetId', 'Cible introuvable.')
    next_url = _safe_post_redirect_target(
        request,
        request.POST.get('next'),
        default=reverse('trust:admin_users'),
    )
    raw_target_type = str(request.POST.get('targetType') or '').strip().upper()
    target_type: str | None = None
    if raw_target_type:
        if raw_target_type not in ACCOUNT_TARGET_TYPES:
            messages.error(request, 'Le paramètre targetType doit être ACCOUNT ou SHOP.')
            return redirect(next_url)
        target_type = raw_target_type

    try:
        res_payload = reactivate_account(
            request,
            normalized_id,
            target_type=target_type,
        )
        messages.success(
            request,
            res_payload.get('message') or f'{normalized_id} a été réactivé avec succès.',
        )
    except ApiClientError as exc:
        expired_redirect = _redirect_if_session_expired(request, exc, next_url=next_url)
        if expired_redirect is not None:
            return expired_redirect
        logger.warning('MS4 reactivate_account(%s) failed (%s): %s', normalized_id, exc.code, exc.message)
        messages.error(request, _friendly_ms4_error(exc, 'Impossible de réactiver cette cible.'))

    return redirect(next_url)


@role_required('ADMIN')
@require_GET
def admin_logs(request):
    """Paginated and filtered moderation audit logs."""
    filter_form = AuditLogFilterForm(data=request.GET)
    logs: list[dict[str, Any]] = []
    pagination: dict[str, Any] | None = None
    api_error: str | None = None

    requested_page = 1
    extra_params: dict[str, str] = {}

    if filter_form.is_valid():
        cleaned = filter_form.cleaned_data
        requested_page = cleaned.get('page') or 1
        limit_val = cleaned.get('limit') or _ADMIN_PAGE_LIMIT
        extra_params = {
            'limit': str(limit_val) if cleaned.get('limit') else '',
            'action': cleaned.get('action') or '',
            'actorId': cleaned.get('actorId') or '',
            'targetType': cleaned.get('targetType') or '',
            'targetId': cleaned.get('targetId') or '',
            'q': cleaned.get('q') or '',
            'from': cleaned.get('from') or '',
            'to': cleaned.get('to') or '',
        }
        try:
            payload = fetch_admin_logs(
                request,
                page=requested_page,
                limit=limit_val,
                action=cleaned.get('action') or None,
                actor_id=cleaned.get('actorId') or None,
                target_type=cleaned.get('targetType') or None,
                target_id=cleaned.get('targetId') or None,
                q=cleaned.get('q') or None,
                from_date=cleaned.get('from') or None,
                to_date=cleaned.get('to') or None,
            )
            raw_logs = payload.get('logs') if isinstance(payload.get('logs'), list) else []
            logs = [_format_audit_log_item(item) for item in raw_logs if isinstance(item, dict)]
            if isinstance(payload.get('pagination'), dict):
                pagination = payload['pagination']
        except ApiClientError as exc:
            expired_redirect = _redirect_if_session_expired(request, exc)
            if expired_redirect is not None:
                return expired_redirect
            logger.warning('MS4 fetch_admin_logs failed (%s): %s', exc.code, exc.message)
            api_error = _friendly_ms4_error(
                exc,
                "Impossible de charger le journal d'audit de modération.",
            )

    return render(
        request,
        'trust/admin_logs.html',
        {
            'filter_form': filter_form,
            'logs': logs,
            'api_error': api_error,
            **_pagination_context(pagination, requested_page, extra_params=extra_params),
        },
    )
