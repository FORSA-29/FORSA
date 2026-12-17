"""
Admin endpoints — Django translation of Node ``admin.controller.ts``.

All routes require ADMIN (MS1 JWT). Merchant documents are proxied from MS1
with a snapshot fallback, exactly like Node.

    GET    /api/admin/dashboard
    GET    /api/admin/logs
    GET    /api/admin/merchants | /:id | /:id/documents | /:id/documents/:filename
    POST   /api/admin/merchants/:id/approve | /reject
    GET    /api/admin/offers
    POST   /api/admin/offers/:id/moderate
    GET    /api/admin/users
    POST   /api/admin/accounts/:id/suspend | /reactivate
    GET    /api/admin/reports
    POST   /api/admin/reports/:id/resolve
    GET    /api/admin/reviews
    DELETE /api/admin/reviews/:id
    GET    /api/admin/date-checks
    POST   /api/admin/date-checks/:id/decide
"""

from __future__ import annotations

import json
import logging
import re
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from urllib.parse import quote

from django.conf import settings
from django.db import transaction
from django.db.models import Avg, Count, Q
from django.http import HttpResponse, JsonResponse
from django.utils import timezone as django_timezone
from django.views.decorators.csrf import csrf_exempt
from rest_framework.decorators import api_view
from rest_framework.response import Response

from common.auth import require_admin
from common.errors import ApiError, error_body
from common.values import iso_z, js_number
from trust.events import publish_trust_event
from trust.models import (
    DateCheck,
    DateCheckResult,
    DateCheckStatus,
    EligibleReservation,
    ModerationLog,
    Report,
    ReportStatus,
    Review,
    Sanction,
    SanctionType,
    ShopRating,
    VerificationRequest,
    VerificationStatus,
)
from trust.moderation import suspend_merchant
from trust.ocr import to_algiers_date_string
from trust.ocr_pipeline import (
    notify_ms2_offer_decision,
    notify_ms2_shop_status,
    process_offer_verification,
)
from trust.presenters import (
    date_check_to_dict,
    moderation_log_to_dict,
    report_to_dict,
    review_to_dict,
    sanction_to_dict,
    shop_rating_to_dict,
    verification_request_to_dict,
)
from trust.views import bad_request, body_of, conflict, not_found, unauthorized

logger = logging.getLogger(__name__)

def threshold() -> int:
    return int(getattr(settings, "REPORT_SUSPENSION_THRESHOLD", 5))


def parse_pagination(request) -> tuple[int, int, int]:
    try:
        page = max(1, int(str(request.query_params.get("page") or "1")))
    except ValueError:
        page = 1
    try:
        limit = min(100, max(1, int(str(request.query_params.get("limit") or "20"))))
    except ValueError:
        limit = 20
    return page, limit, (page - 1) * limit


def pagination_meta(page: int, limit: int, total: int) -> dict:
    return {
        "page": page,
        "limit": limit,
        "total": total,
        "totalPages": max(1, -(-total // limit)) if limit else 1,
    }


def admin_claims(request):
    claims = require_admin(request)
    if not claims.sub:
        raise unauthorized()
    return claims


def open_report_counts(shop_ids: list[str]) -> dict[str, int]:
    if not shop_ids:
        return {}
    rows = (
        Report.objects.filter(shop_id__in=shop_ids, status=ReportStatus.OPEN)
        .values("shop_id")
        .annotate(count=Count("id"))
    )
    return {row["shop_id"]: row["count"] for row in rows}


# ---------------------------------------------------------------------------
# Dashboard + audit logs
# ---------------------------------------------------------------------------
@api_view(["GET"])
def get_dashboard(request):
    admin_claims(request)
    sync_pending_merchants(request)
    sync_pending_offers()

    pending = VerificationRequest.objects.filter(
        status=VerificationStatus.PENDING, suspended_at__isnull=True
    ).count()
    approved = VerificationRequest.objects.filter(
        status=VerificationStatus.APPROVED, suspended_at__isnull=True
    ).count()
    suspended = VerificationRequest.objects.filter(
        Q(suspended_at__isnull=False) | Q(status=VerificationStatus.SUSPENDED)
    ).count()
    open_reports = Report.objects.filter(status=ReportStatus.OPEN).count()
    # Même périmètre que la file manuelle (MANUAL_REVIEW + PENDING bloqués).
    manual_date_checks = DateCheck.objects.filter(
        status__in=[DateCheckStatus.MANUAL_REVIEW, DateCheckStatus.PENDING]
    ).count()
    total_reviews = Review.objects.count()
    recent_logs = ModerationLog.objects.order_by("-created_at", "-id")[:20]

    report_groups = (
        Report.objects.filter(status=ReportStatus.OPEN)
        .values("shop_id")
        .annotate(count=Count("id"))
        .order_by("-count")[:10]
    )

    return Response(
        {
            "kpis": {
                "pendingMerchants": pending,
                "approvedMerchants": approved,
                "suspendedMerchants": suspended,
                "openReports": open_reports,
                "manualDateChecks": manual_date_checks,
                "totalReviews": total_reviews,
                "suspensionThreshold": threshold(),
            },
            "shopReportCounts": [
                {"shopId": row["shop_id"], "distinctReportsCount": row["count"]}
                for row in report_groups
            ],
            "recentLogs": [moderation_log_to_dict(log) for log in recent_logs],
        }
    )


MAX_LOG_PAGE = 1_000_000
_DATE_ONLY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_ISO_DATETIME_RE = re.compile(
    r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$"
)


def _parse_log_int_param(request, name: str, default: int, max_value: int) -> int:
    raw = request.query_params.get(name)
    if raw is None:
        return default
    raw_text = str(raw).strip()
    if not re.fullmatch(r"\d+", raw_text):
        raise bad_request(f"Le paramètre {name} doit être un entier.")
    value = int(raw_text)
    if value < 1 or value > max_value:
        raise bad_request(
            f"Le paramètre {name} doit être compris entre 1 et {max_value}."
        )
    return value


def _optional_log_filter(request, name: str, max_length: int) -> str | None:
    raw = request.query_params.get(name)
    if raw is None:
        return None
    text = str(raw).strip()
    if text == "":
        return None
    if len(text) > max_length:
        raise bad_request(f"Le paramètre {name} est trop long.")
    return text


def _parse_audit_date_param(raw: str, field: str) -> tuple[datetime, bool]:
    if _DATE_ONLY_RE.match(raw):
        try:
            value = datetime.strptime(raw, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        except ValueError:
            raise bad_request(f"Paramètre '{field}' invalide : la date {raw} n'existe pas.")
        if value.strftime("%Y-%m-%d") != raw:
            raise bad_request(f"Paramètre '{field}' invalide : la date {raw} n'existe pas.")
        return value, True

    if not _ISO_DATETIME_RE.match(raw):
        raise bad_request(
            f"Paramètre '{field}' invalide : format attendu YYYY-MM-DD ou ISO 8601 avec fuseau horaire."
        )

    try:
        value = datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        raise bad_request(f"Paramètre '{field}' invalide : date/heure inexistante.")
    return value, False


@api_view(["GET"])
def list_logs(request):
    admin_claims(request)

    page = _parse_log_int_param(request, "page", 1, MAX_LOG_PAGE)
    limit = _parse_log_int_param(request, "limit", 20, 100)
    action = _optional_log_filter(request, "action", 100)
    actor_id = _optional_log_filter(request, "actorId", 100)
    target_type = _optional_log_filter(request, "targetType", 100)
    target_id = _optional_log_filter(request, "targetId", 100)
    q = _optional_log_filter(request, "q", 200)
    from_raw = _optional_log_filter(request, "from", 40)
    to_raw = _optional_log_filter(request, "to", 40)

    from_boundary = _parse_audit_date_param(from_raw, "from") if from_raw else None
    to_boundary = _parse_audit_date_param(to_raw, "to") if to_raw else None

    if from_boundary and to_boundary:
        upper = (
            to_boundary[0] + timedelta(days=1) - timedelta(milliseconds=1)
            if to_boundary[1]
            else to_boundary[0]
        )
        if from_boundary[0] > upper:
            raise bad_request(
                "Le paramètre 'from' ne peut pas être postérieur au paramètre 'to'."
            )

    qs = ModerationLog.objects.all()
    if action:
        qs = qs.filter(action=action)
    if actor_id:
        qs = qs.filter(actor_id=actor_id)
    if target_type:
        qs = qs.filter(target_type=target_type)
    if target_id:
        qs = qs.filter(target_id=target_id)

    if from_boundary:
        qs = qs.filter(created_at__gte=from_boundary[0])
    if to_boundary:
        if to_boundary[1]:
            # A calendar date for 'to' includes the whole UTC day.
            qs = qs.filter(created_at__lt=to_boundary[0] + timedelta(days=1))
        else:
            qs = qs.filter(created_at__lte=to_boundary[0])

    if q:
        qs = qs.filter(
            Q(reason__icontains=q)
            | Q(target_id__icontains=q)
            | Q(action__icontains=q)
            | Q(target_type__icontains=q)
        )

    total = qs.count()
    skip = (page - 1) * limit
    logs = qs.order_by("-created_at", "-id")[skip:skip + limit]

    return Response(
        {
            "logs": [moderation_log_to_dict(log) for log in logs],
            "pagination": pagination_meta(page, limit, total),
        }
    )


# ---------------------------------------------------------------------------
# Merchants
# ---------------------------------------------------------------------------
@api_view(["GET"])
def list_merchants(request):
    admin_claims(request)
    sync_pending_merchants(request)
    page, limit, skip = parse_pagination(request)
    raw_status = str(request.query_params.get("status") or "all").upper()

    qs = VerificationRequest.objects.all()
    if raw_status == "SUSPENDED":
        qs = qs.filter(Q(suspended_at__isnull=False) | Q(status=VerificationStatus.SUSPENDED))
    elif raw_status in (
        VerificationStatus.PENDING,
        VerificationStatus.APPROVED,
        VerificationStatus.REJECTED,
    ):
        qs = qs.filter(status=raw_status, suspended_at__isnull=True)

    total = qs.count()
    merchants = list(qs.order_by("-created_at", "-id")[skip:skip + limit])
    counts = open_report_counts([m.shop_id for m in merchants])

    return Response(
        {
            "merchants": [
                {
                    **verification_request_to_dict(m),
                    "isSuspended": m.is_suspended,
                    "distinctReportsCount": counts.get(m.shop_id, 0),
                    "suspensionThreshold": threshold(),
                }
                for m in merchants
            ],
            "pagination": pagination_meta(page, limit, total),
        }
    )


@api_view(["GET"])
def get_merchant_details(request, shop_id: str):
    admin_claims(request)
    merchant = VerificationRequest.objects.filter(shop_id=shop_id).first()
    if merchant is None:
        raise not_found("Dossier commerçant introuvable.")

    reports = list(Report.objects.filter(shop_id=shop_id).order_by("-created_at", "-id"))
    sanctions = list(Sanction.objects.filter(target_id=shop_id).order_by("-created_at", "-id"))
    rating = ShopRating.objects.filter(shop_id=shop_id).first()
    logs = ModerationLog.objects.filter(target_id=shop_id).order_by("-created_at", "-id")[:15]

    latest_reactivation = next(
        (s for s in sanctions if s.type == SanctionType.REACTIVATION), None
    )
    distinct_count = len(
        {
            r.reporter_id
            for r in reports
            if r.status == ReportStatus.OPEN
            and (latest_reactivation is None or r.created_at > latest_reactivation.created_at)
        }
    )

    return Response(
        {
            "merchant": {
                **verification_request_to_dict(merchant),
                "distinctReportsCount": distinct_count,
                "suspensionThreshold": threshold(),
            },
            "rating": shop_rating_to_dict(rating)
            if rating is not None
            else {"shopId": shop_id, "averageRating": 0, "totalReviews": 0},
            "reports": [report_to_dict(r) for r in reports],
            "sanctions": [sanction_to_dict(s) for s in sanctions],
            "logs": [moderation_log_to_dict(log) for log in logs],
        }
    )


def _forwarded_auth(request) -> str:
    return request.headers.get("Authorization", "")


def _ms1_patch_shop_status(
    shop_id: str,
    auth_header: str,
    *,
    status: str,
    reason: str | None = None,
) -> bool:
    import sys

    if "test" in sys.argv or not auth_header:
        return False
    ms1_base = str(getattr(settings, "MS1_BASE_URL", "") or "").strip().rstrip("/")
    if not ms1_base:
        return False
    payload_dict: dict[str, object] = {"status": status, "silent": True}
    if reason:
        payload_dict["reason"] = reason
    req = urllib.request.Request(
        f"{ms1_base}/api/shops/{quote(shop_id, safe='')}/status",
        data=json.dumps(payload_dict).encode("utf-8"),
        headers={
            "Authorization": auth_header,
            "Content-Type": "application/json",
            "Accept": "application/json",
        },
        method="PATCH",
    )
    try:
        with urllib.request.urlopen(req, timeout=float(getattr(settings, "MS1_TIMEOUT_SECONDS", 4))) as resp:
            return 200 <= getattr(resp, "status", 200) < 300
    except Exception as exc:  # noqa: BLE001 - RabbitMQ remains the async fallback
        logger.warning("[MS4-Admin] Synchro HTTP statut boutique vers MS1 impossible pour %s: %s", shop_id, exc)
        return False


def _ms1_get_json(url: str, auth_header: str, timeout: float):
    req = urllib.request.Request(
        url,
        headers={"Authorization": auth_header, "Accept": "application/json"},
        method="GET",
    )
    with urllib.request.urlopen(req, timeout=timeout) as response:
        return json.loads(response.read().decode("utf-8", errors="replace"))


def sync_pending_merchants(request) -> int:
    """Replie dans la file admin les boutiques PENDING de MS1 manquantes.

    Le consumer RabbitMQ (`shop.created` / `merchant.submitted`) crée
    normalement les `VerificationRequest`. S'il est arrêté au moment où le
    commerçant soumet son dossier, l'événement reste en file et l'admin ne
    voit rien (« le dossier ne part pas à l'admin »). Cet appel idempotent,
    exécuté à l'ouverture de la file admin, garantit que MS1 et MS4 restent
    alignés dès que le dossier existe côté MS1.
    """
    if not getattr(settings, "MS4_SYNC_PENDING_MERCHANTS", True):
        return 0

    ms1_base = str(getattr(settings, "MS1_BASE_URL", "http://localhost:3001")).rstrip("/")
    timeout = float(getattr(settings, "MS1_TIMEOUT_SECONDS", 4))
    try:
        data = _ms1_get_json(
            f"{ms1_base}/api/shops/pending",
            _forwarded_auth(request),
            timeout=timeout,
        )
    except Exception as exc:  # noqa: BLE001 - MS1 indisponible : file locale inchangée
        logger.warning("[MS4-Admin] Synchronisation des dossiers MS1 impossible: %s", exc)
        return 0

    shops = data.get("shops") if isinstance(data, dict) else None
    if not isinstance(shops, list):
        return 0

    created = 0
    for shop in shops:
        if not isinstance(shop, dict):
            continue
        shop_id = shop.get("id")
        user_id = shop.get("userId")
        if not shop_id or not user_id:
            continue
        if VerificationRequest.objects.filter(shop_id=shop_id).exists():
            continue
        documents = shop.get("documents") if isinstance(shop.get("documents"), list) else []
        VerificationRequest.objects.create(
            shop_id=shop_id,
            user_id=user_id,
            shop_name=shop.get("name") or "Boutique sans nom",
            address=shop.get("address"),
            latitude=shop.get("latitude"),
            longitude=shop.get("longitude"),
            phone=shop.get("phone"),
            documents=documents,
            documents_count=len(documents),
            status=VerificationStatus.PENDING,
        )
        created += 1

    if created:
        logger.info(
            "[MS4-Admin] %s dossier(s) commerçant(s) récupéré(s) depuis MS1 (consumer indisponible ?).",
            created,
        )
    return created


def sync_pending_offers() -> int:
    """Replie dans la file OCR les offres PENDING_VERIFICATION de MS2 manquantes."""
    if not getattr(settings, "MS4_SYNC_PENDING_OFFERS", True):
        return 0

    ms2_base = str(getattr(settings, "MS2_BASE_URL", "") or "").strip().rstrip("/")
    internal_key = str(getattr(settings, "INTERNAL_API_KEY", "") or "").strip()
    if not ms2_base or not internal_key:
        return 0

    req = urllib.request.Request(
        f"{ms2_base}/internal/offers/pending-verification",
        headers={
            "Accept": "application/json",
            "X-Internal-API-Key": internal_key,
        },
        method="GET",
    )
    try:
        with urllib.request.urlopen(req, timeout=float(getattr(settings, "MS2_TIMEOUT_SECONDS", 8))) as resp:
            payload = json.loads(resp.read().decode("utf-8", errors="replace"))
    except Exception as exc:  # noqa: BLE001
        logger.warning("[MS4-Admin] Synchronisation des offres MS2 impossible: %s", exc)
        return 0

    offers = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(offers, list):
        return 0

    synced = 0
    for item in offers:
        if not isinstance(item, dict):
            continue
        offer_id = item.get("offerId") or item.get("id")
        if not offer_id:
            continue
        existing = DateCheck.objects.filter(offer_id=offer_id).first()
        verif_id = item.get("verificationEventId")
        if existing is not None and (not verif_id or existing.verification_event_id == verif_id):
            continue
        process_offer_verification(
            item,
            event_id=verif_id,
            event_type="offer.needs_verification",
            publish_events=True,
            sync_ms2=True,
        )
        synced += 1
    return synced


@api_view(["GET"])
def get_merchant_documents(request, shop_id: str):
    admin_claims(request)
    merchant = VerificationRequest.objects.filter(shop_id=shop_id).first()
    ms1_base = str(getattr(settings, "MS1_BASE_URL", "http://localhost:3001")).rstrip("/")

    try:
        data = _ms1_get_json(
            f"{ms1_base}/api/shops/{quote(shop_id, safe='')}/documents",
            _forwarded_auth(request),
            timeout=4,
        )
        documents = data.get("documents") if isinstance(data, dict) else []
        return Response({"source": "ms1", "shopId": shop_id, "documents": documents or []})
    except Exception:
        if merchant is None:
            raise not_found("Dossier commerçant introuvable.")
        documents = merchant.documents if isinstance(merchant.documents, list) else []
        return Response(
            {"source": "ms4_snapshot", "shopId": shop_id, "documents": documents}
        )


@csrf_exempt
def download_merchant_document(request, shop_id: str, filename: str):
    """Proxy a merchant document file from MS1 (ADMIN, plain view)."""
    try:
        from common.auth import verify_ms1_jwt

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            raise unauthorized()
        claims = verify_ms1_jwt(auth_header[7:])
        if claims.role != "ADMIN":
            raise ApiError(
                f"Role '{claims.role}' cannot access this resource.",
                code="FORBIDDEN",
                status=403,
            )

        safe_name = filename.replace("\\", "/").rstrip("/").split("/")[-1]
        ms1_base = str(getattr(settings, "MS1_BASE_URL", "http://localhost:3001")).rstrip("/")
        url = (
            f"{ms1_base}/api/shops/{quote(shop_id, safe='')}"
            f"/documents/{quote(safe_name, safe='')}"
        )
        req = urllib.request.Request(
            url,
            headers={"Authorization": auth_header},
            method="GET",
        )
        try:
            with urllib.request.urlopen(req, timeout=8) as upstream:
                content = upstream.read()
                content_type = upstream.headers.get("Content-Type")
                disposition = upstream.headers.get("Content-Disposition")
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                raise not_found("Document introuvable sur MS1.")
            raise

        response = HttpResponse(content, status=200)
        if content_type:
            response["Content-Type"] = content_type
        if disposition:
            response["Content-Disposition"] = disposition
        return response
    except ApiError as exc:
        return JsonResponse(error_body(exc.code, exc.message, exc.details), status=exc.status)


@api_view(["POST"])
def approve_merchant(request, shop_id: str):
    claims = admin_claims(request)
    admin_id = claims.sub

    existing = VerificationRequest.objects.filter(shop_id=shop_id).first()
    if existing is None:
        raise not_found("Dossier commerçant introuvable.")
    if existing.suspended_at is not None or existing.status != VerificationStatus.PENDING:
        raise conflict("Seul un dossier en attente (PENDING) non suspendu peut être approuvé.")

    now = django_timezone.now()
    with transaction.atomic():
        existing.status = VerificationStatus.APPROVED
        existing.rejection_reason = None
        existing.decided_by = admin_id
        existing.decided_at = now
        existing.save(update_fields=["status", "rejection_reason", "decided_by", "decided_at", "updated_at"])
        ModerationLog.objects.create(
            actor_id=admin_id,
            actor_role="ADMIN",
            action="MERCHANT_APPROVED",
            target_type="SHOP",
            target_id=shop_id,
        )
        updated = existing
        auth_header = _forwarded_auth(request)
        transaction.on_commit(
            lambda: (
                publish_trust_event(
                    "merchant.approved",
                    {
                        "shopId": shop_id,
                        "shopName": updated.shop_name,
                        "userId": updated.user_id,
                        "merchantId": updated.user_id,
                        "adminId": admin_id,
                        "decidedAt": iso_z(now),
                    },
                ),
                _ms1_patch_shop_status(shop_id, auth_header, status="APPROVED"),
                notify_ms2_shop_status(
                    shop_id,
                    status="APPROVED",
                    merchant_id=updated.user_id,
                    shop_name=updated.shop_name,
                    address=updated.address,
                    latitude=updated.latitude,
                    longitude=updated.longitude,
                ),
            )
        )

    return Response({"merchant": verification_request_to_dict(updated)})


@api_view(["POST"])
def reject_merchant(request, shop_id: str):
    claims = admin_claims(request)
    admin_id = claims.sub

    body = body_of(request)
    reason = body.get("reason")
    reason_text = reason.strip() if isinstance(reason, str) else ""
    if len(reason_text) < 5:
        raise bad_request("Le motif de rejet doit contenir au moins 5 caractères.")

    existing = VerificationRequest.objects.filter(shop_id=shop_id).first()
    if existing is None:
        raise not_found("Dossier commerçant introuvable.")
    if existing.suspended_at is not None or existing.status != VerificationStatus.PENDING:
        raise conflict("Seul un dossier en attente (PENDING) non suspendu peut être rejeté.")

    now = django_timezone.now()
    with transaction.atomic():
        existing.status = VerificationStatus.REJECTED
        existing.rejection_reason = reason_text
        existing.decided_by = admin_id
        existing.decided_at = now
        existing.save(update_fields=["status", "rejection_reason", "decided_by", "decided_at", "updated_at"])
        ModerationLog.objects.create(
            actor_id=admin_id,
            actor_role="ADMIN",
            action="MERCHANT_REJECTED",
            target_type="SHOP",
            target_id=shop_id,
            reason=reason_text,
        )
        updated = existing
        auth_header = _forwarded_auth(request)
        transaction.on_commit(
            lambda: (
                publish_trust_event(
                    "merchant.rejected",
                    {
                        "shopId": shop_id,
                        "shopName": updated.shop_name,
                        "userId": updated.user_id,
                        "merchantId": updated.user_id,
                        "adminId": admin_id,
                        "reason": reason_text,
                        "decidedAt": iso_z(now),
                    },
                ),
                _ms1_patch_shop_status(shop_id, auth_header, status="REJECTED", reason=reason_text),
                notify_ms2_shop_status(
                    shop_id,
                    status="REJECTED",
                    merchant_id=updated.user_id,
                    shop_name=updated.shop_name,
                    address=updated.address,
                    latitude=updated.latitude,
                    longitude=updated.longitude,
                ),
            )
        )

    return Response({"merchant": verification_request_to_dict(updated)})


# ---------------------------------------------------------------------------
# Reports (admin)
# ---------------------------------------------------------------------------
@api_view(["GET"])
def list_reports(request):
    admin_claims(request)
    page, limit, skip = parse_pagination(request)
    raw_status = str(request.query_params.get("status") or "all").upper()
    shop_id = request.query_params.get("shopId")

    qs = Report.objects.all()
    if raw_status in (
        ReportStatus.OPEN,
        ReportStatus.RESOLVED,
        ReportStatus.DISMISSED,
        ReportStatus.ARCHIVED,
    ):
        qs = qs.filter(status=raw_status)
    if shop_id:
        qs = qs.filter(shop_id=str(shop_id))

    total = qs.count()
    reports = list(qs.order_by("-created_at", "-id")[skip:skip + limit])

    shop_ids = sorted({r.shop_id for r in reports})
    counts = open_report_counts(shop_ids)
    merchants = {
        m.shop_id: m
        for m in VerificationRequest.objects.filter(shop_id__in=shop_ids)
    }

    return Response(
        {
            "reports": [
                {
                    **report_to_dict(r),
                    "shopName": merchants[r.shop_id].shop_name if r.shop_id in merchants else r.shop_id,
                    "shopStatus": merchants[r.shop_id].status if r.shop_id in merchants else "UNKNOWN",
                    "distinctReportsCount": counts.get(r.shop_id, 0),
                    "suspensionThreshold": threshold(),
                }
                for r in reports
            ],
            "pagination": pagination_meta(page, limit, total),
        }
    )


@api_view(["POST"])
def resolve_report(request, report_id: str):
    claims = admin_claims(request)
    admin_id = claims.sub

    body = body_of(request)
    status_value = body.get("status", "RESOLVED")
    if status_value not in (ReportStatus.RESOLVED, ReportStatus.DISMISSED):
        raise bad_request("status doit être RESOLVED ou DISMISSED.")
    resolution_note = body.get("resolutionNote")
    if resolution_note is not None:
        if not isinstance(resolution_note, str) or len(resolution_note.strip()) > 1000:
            raise bad_request("String must contain at most 1000 character(s)")
        resolution_note = resolution_note.strip() or None

    report = Report.objects.filter(id=report_id).first()
    if report is None:
        raise not_found("Signalement introuvable.")
    if report.status != ReportStatus.OPEN:
        raise conflict(f"Ce signalement a déjà été traité (statut actuel : {report.status}).")

    with transaction.atomic():
        report.status = status_value
        report.resolution_note = resolution_note
        report.resolved_by = admin_id
        report.resolved_at = django_timezone.now()
        report.save(update_fields=["status", "resolution_note", "resolved_by", "resolved_at", "updated_at"])
        ModerationLog.objects.create(
            actor_id=admin_id,
            actor_role="ADMIN",
            action="REPORT_DISMISSED" if status_value == ReportStatus.DISMISSED else "REPORT_RESOLVED",
            target_type="REPORT",
            target_id=report.id,
            reason=resolution_note,
        )

    return Response({"report": report_to_dict(report)})


# ---------------------------------------------------------------------------
# Users / account moderation
# ---------------------------------------------------------------------------
@api_view(["GET"])
def list_users(request):
    admin_claims(request)
    page, limit, skip = parse_pagination(request)

    merchants = VerificationRequest.objects.order_by("-created_at", "-id")
    reservations = EligibleReservation.objects.order_by("-created_at")
    sanctions = Sanction.objects.filter(active=True)

    active_by_target: dict[str, Sanction] = {}
    for sanction in sanctions:
        active_by_target[sanction.target_id] = sanction

    users_by_id: dict[str, dict] = {}

    for m in merchants:
        is_suspended = m.is_suspended
        users_by_id[m.user_id] = {
            "userId": m.user_id,
            "role": "MERCHANT",
            "shopId": m.shop_id,
            "name": m.shop_name,
            "email": None,
            "status": "SUSPENDED" if is_suspended else m.status,
            "suspendedAt": iso_z(m.suspended_at),
            "activeSanction": sanction_to_dict(active_by_target[m.shop_id])
            if m.shop_id in active_by_target
            else sanction_to_dict(active_by_target[m.user_id])
            if m.user_id in active_by_target
            else None,
        }

    for r in reservations:
        if r.customer_id not in users_by_id:
            sanction = active_by_target.get(r.customer_id)
            users_by_id[r.customer_id] = {
                "userId": r.customer_id,
                "role": "CUSTOMER",
                "shopId": None,
                "name": r.customer_name or "Client FORSA",
                "email": r.customer_email,
                "status": "SUSPENDED" if sanction else "ACTIVE",
                "activeSanction": sanction_to_dict(sanction) if sanction else None,
            }

    all_users = list(users_by_id.values())
    return Response(
        {
            "users": all_users[skip:skip + limit],
            "pagination": pagination_meta(page, limit, len(all_users)),
        }
    )


def _extract_optional_target_type(request, body_target_type) -> str | None:
    raw_query = request.query_params.get("targetType")
    query_target_type: str | None = None

    if raw_query is not None:
        normalized = str(raw_query).strip().upper()
        if normalized not in ("ACCOUNT", "SHOP"):
            raise bad_request("Le paramètre targetType doit être ACCOUNT ou SHOP.")
        query_target_type = normalized

    if body_target_type and query_target_type and body_target_type != query_target_type:
        raise bad_request(
            "Le paramètre targetType est incohérent entre la requête et le corps."
        )

    return body_target_type or query_target_type


def _validate_target_type_value(value) -> str | None:
    if value is None:
        return None
    if value not in ("ACCOUNT", "SHOP"):
        raise bad_request("targetType doit être ACCOUNT ou SHOP.")
    return value


def _resolve_account_target(target_id: str, explicit_target_type: str | None):
    """Return ("ACCOUNT", target_id) or ("SHOP", verification_request)."""
    if explicit_target_type == "ACCOUNT":
        return "ACCOUNT", target_id

    shop = VerificationRequest.objects.filter(shop_id=target_id).first()

    if explicit_target_type == "SHOP":
        if shop is None:
            raise not_found("Dossier commerçant introuvable.")
        return "SHOP", shop

    if shop is not None:
        return "SHOP", shop

    return "ACCOUNT", target_id


@api_view(["POST"])
def suspend_account(request, target_id: str):
    claims = admin_claims(request)
    admin_id = claims.sub

    body = body_of(request)
    reason_raw = body.get("reason", "ADMIN_MANUAL_SUSPENSION")
    reason_text = reason_raw.strip() if isinstance(reason_raw, str) else ""
    if len(reason_text) < 5:
        raise bad_request("Le motif de suspension est requis.")

    body_target_type = _validate_target_type_value(body.get("targetType"))
    explicit_target_type = _extract_optional_target_type(request, body_target_type)
    kind, target = _resolve_account_target(target_id, explicit_target_type)

    if kind == "ACCOUNT":
        now = django_timezone.now()
        already_suspended = False
        with transaction.atomic():
            existing_sanction = Sanction.objects.filter(
                target_id=target,
                target_type="ACCOUNT",
                type=SanctionType.ACCOUNT_SUSPENSION,
                active=True,
            ).first()
            if existing_sanction is not None:
                already_suspended = True
            else:
                Sanction.objects.create(
                    target_type="ACCOUNT",
                    target_id=target,
                    user_id=target,
                    type=SanctionType.ACCOUNT_SUSPENSION,
                    reason=reason_text,
                    automatic=False,
                    issued_by=admin_id,
                    active=True,
                )
                ModerationLog.objects.create(
                    actor_id=admin_id,
                    actor_role="ADMIN",
                    action="ACCOUNT_SUSPENDED",
                    target_type="ACCOUNT",
                    target_id=target,
                    reason=reason_text,
                )
                transaction.on_commit(
                    lambda: publish_trust_event(
                        "user.suspended",
                        {
                            "userId": target,
                            "adminId": admin_id,
                            "reason": reason_text,
                            "suspendedAt": iso_z(now),
                        },
                    )
                )

        return Response(
            {
                "message": "Compte utilisateur déjà suspendu."
                if already_suspended
                else "Compte utilisateur suspendu.",
                "targetId": target,
                "alreadySuspended": already_suspended,
            }
        )

    shop = target
    total_reports = Report.objects.filter(
        shop_id=shop.shop_id, status=ReportStatus.OPEN
    ).count()
    result = suspend_merchant(
        shop_id=shop.shop_id,
        reason=reason_text,
        actor_id=admin_id,
        actor_role="ADMIN",
        automatic=False,
        total_reports=total_reports,
    )
    if not result.already_suspended:
        _ms1_patch_shop_status(
            shop.shop_id,
            _forwarded_auth(request),
            status="SUSPENDED",
            reason=reason_text,
        )
        notify_ms2_shop_status(
            shop.shop_id,
            status="SUSPENDED",
            merchant_id=shop.user_id,
            shop_name=shop.shop_name,
            address=shop.address,
            latitude=shop.latitude,
            longitude=shop.longitude,
        )

    return Response(
        {
            "message": "Boutique déjà suspendue."
            if result.already_suspended
            else "Compte / boutique suspendu avec succès.",
            **result.to_dict(),
        }
    )


@api_view(["POST"])
def reactivate_account(request, target_id: str):
    claims = admin_claims(request)
    admin_id = claims.sub

    body = body_of(request)
    body_target_type = _validate_target_type_value(body.get("targetType"))
    explicit_target_type = _extract_optional_target_type(request, body_target_type)
    kind, target = _resolve_account_target(target_id, explicit_target_type)

    now = django_timezone.now()

    if kind == "ACCOUNT":
        with transaction.atomic():
            active_sanction = Sanction.objects.filter(
                target_id=target,
                target_type="ACCOUNT",
                type=SanctionType.ACCOUNT_SUSPENSION,
                active=True,
            ).first()
            if active_sanction is None:
                raise conflict("Ce compte utilisateur n’est pas actuellement suspendu.")

            Sanction.objects.filter(
                target_id=target,
                target_type="ACCOUNT",
                type=SanctionType.ACCOUNT_SUSPENSION,
                active=True,
            ).update(active=False, lifted_by=admin_id, lifted_at=now)

            ModerationLog.objects.create(
                actor_id=admin_id,
                actor_role="ADMIN",
                action="ACCOUNT_REACTIVATED",
                target_type="ACCOUNT",
                target_id=target,
            )
            transaction.on_commit(
                lambda: publish_trust_event(
                    "user.reactivated",
                    {
                        "userId": target,
                        "adminId": admin_id,
                        "reactivatedAt": iso_z(now),
                    },
                )
            )

        return Response({"message": "Compte réactivé.", "targetId": target})

    shop = target
    with transaction.atomic():
        existing = VerificationRequest.objects.filter(shop_id=shop.shop_id).first()
        if existing is None:
            raise not_found("Dossier commerçant introuvable.")

        if existing.suspended_at is None and existing.status != VerificationStatus.SUSPENDED:
            raise conflict("Cette boutique n’est pas actuellement suspendue.")

        existing.status = (
            VerificationStatus.APPROVED
            if existing.status == VerificationStatus.SUSPENDED
            else existing.status
        )
        existing.suspended_at = None
        existing.suspension_reason = None
        existing.decided_by = admin_id
        existing.decided_at = now
        existing.save(
            update_fields=[
                "status",
                "suspended_at",
                "suspension_reason",
                "decided_by",
                "decided_at",
                "updated_at",
            ]
        )

        # Archive existing OPEN reports so the suspension counter restarts.
        Report.objects.filter(shop_id=existing.shop_id, status=ReportStatus.OPEN).update(
            status=ReportStatus.ARCHIVED,
            resolved_by=admin_id,
            resolved_at=now,
            resolution_note="Archivé automatiquement suite à la réactivation de la boutique.",
        )

        Sanction.objects.filter(
            target_id=existing.shop_id, target_type="SHOP", active=True
        ).update(active=False, lifted_by=admin_id, lifted_at=now)

        Sanction.objects.create(
            target_type="SHOP",
            target_id=existing.shop_id,
            user_id=existing.user_id,
            type=SanctionType.REACTIVATION,
            reason="ADMIN_REACTIVATION",
            automatic=False,
            issued_by=admin_id,
            active=False,
        )

        ModerationLog.objects.create(
            actor_id=admin_id,
            actor_role="ADMIN",
            action="MERCHANT_REACTIVATED",
            target_type="SHOP",
            target_id=existing.shop_id,
        )

        updated = existing
        auth_header = _forwarded_auth(request)
        transaction.on_commit(
            lambda: (
                publish_trust_event(
                    "merchant.reactivated",
                    {
                        "shopId": updated.shop_id,
                        "shopName": updated.shop_name,
                        "userId": updated.user_id,
                        "merchantId": updated.user_id,
                        "adminId": admin_id,
                        "reactivatedAt": iso_z(now),
                    },
                ),
                _ms1_patch_shop_status(updated.shop_id, auth_header, status="APPROVED"),
                notify_ms2_shop_status(
                    updated.shop_id,
                    status="APPROVED",
                    merchant_id=updated.user_id,
                    shop_name=updated.shop_name,
                    address=updated.address,
                    latitude=updated.latitude,
                    longitude=updated.longitude,
                ),
            )
        )

    return Response({"merchant": verification_request_to_dict(updated)})


# ---------------------------------------------------------------------------
# Offers & OCR date checks
# ---------------------------------------------------------------------------
def apply_date_check_decision(
    *,
    id_or_offer_id: str,
    approved: bool,
    admin_id: str,
    note: str | None,
    log_action: str,
    log_target_type: str,
) -> DateCheck:
    existing = (
        DateCheck.objects.filter(Q(id=id_or_offer_id) | Q(offer_id=id_or_offer_id))
        .order_by("created_at")
        .first()
    )
    if existing is None:
        raise not_found("Vérification de date OCR introuvable.")

    if existing.status not in (DateCheckStatus.MANUAL_REVIEW, DateCheckStatus.PENDING):
        raise conflict(
            f"Décision déjà enregistrée pour cette vérification ({existing.status})."
        )

    today_str = to_algiers_date_string()

    # Guard: manual approval of an expired date MUST return 409 Conflict.
    if approved and (
        existing.result == DateCheckResult.EXPIRED_DATE
        or (existing.typed_date and existing.typed_date < today_str)
        or (existing.extracted_date and existing.extracted_date < today_str)
    ):
        raise conflict(
            "Impossible d’approuver manuellement une offre dont la date de péremption est expirée."
        )

    now = django_timezone.now()
    with transaction.atomic():
        existing.status = (
            DateCheckStatus.APPROVED if approved else DateCheckStatus.REJECTED
        )
        existing.result = DateCheckResult.MATCH if approved else DateCheckResult.MISMATCH
        existing.decided_by = admin_id
        existing.decision_note = note
        existing.decided_at = now
        existing.save(
            update_fields=[
                "status",
                "result",
                "decided_by",
                "decision_note",
                "decided_at",
                "updated_at",
            ]
        )
        ModerationLog.objects.create(
            actor_id=admin_id,
            actor_role="ADMIN",
            action=log_action,
            target_type=log_target_type,
            target_id=existing.offer_id,
            reason=note,
        )
        updated = existing

        verified_date = updated.typed_date or updated.extracted_date
        event_payload = {
            "offerId": existing.offer_id,
            "shopId": existing.shop_id,
            "verificationEventId": existing.verification_event_id,
            "result": updated.result,
            "confidence": js_number(updated.confidence) if updated.confidence is not None else 1,
            "extractedDate": updated.extracted_date or updated.typed_date,
            "typedDate": updated.typed_date,
        }
        if approved:
            full_payload = {
                **event_payload,
                "verifiedDate": verified_date,
                "verified": True,
                "manualApproval": True,
            }
            transaction.on_commit(
                lambda payload=full_payload: (
                    publish_trust_event("offer.date_verified", payload),
                    notify_ms2_offer_decision(existing.offer_id, "offer.date_verified", payload),
                )
            )
        else:
            rejected_payload = {
                **event_payload,
                "verified": False,
                "rejectionReason": note or "Date de péremption refusée par la modération.",
            }
            transaction.on_commit(
                lambda payload=rejected_payload: (
                    publish_trust_event("offer.date_verified.rejected", payload),
                    notify_ms2_offer_decision(
                        existing.offer_id, "offer.date_verified.rejected", payload
                    ),
                )
            )

    return updated


@api_view(["GET"])
def list_offers_for_moderation(request):
    admin_claims(request)
    sync_pending_offers()
    page, limit, skip = parse_pagination(request)
    qs = DateCheck.objects.all()
    total = qs.count()
    offers = qs.order_by("-created_at", "-id")[skip:skip + limit]
    return Response(
        {
            "offers": [date_check_to_dict(d) for d in offers],
            "pagination": pagination_meta(page, limit, total),
        }
    )


@api_view(["POST"])
def moderate_offer(request, offer_id: str):
    claims = admin_claims(request)
    admin_id = claims.sub

    body = body_of(request)
    action = body.get("action")
    if action not in ("APPROVE", "REJECT"):
        raise bad_request("action doit être APPROVE ou REJECT.")
    reason = body.get("reason")
    if reason is not None:
        if not isinstance(reason, str) or len(reason.strip()) > 1000:
            raise bad_request("String must contain at most 1000 character(s)")
        reason = reason.strip() or None

    updated = apply_date_check_decision(
        id_or_offer_id=offer_id,
        approved=action == "APPROVE",
        admin_id=admin_id,
        note=reason,
        log_action="OFFER_APPROVED" if action == "APPROVE" else "OFFER_REJECTED",
        log_target_type="OFFER",
    )
    return Response({"offer": date_check_to_dict(updated)})


@api_view(["GET"])
def list_date_checks(request):
    admin_claims(request)
    sync_pending_offers()
    page, limit, skip = parse_pagination(request)
    raw_status = str(request.query_params.get("status") or "manual").lower()

    status_map = {
        "manual": DateCheckStatus.MANUAL_REVIEW,
        "pending": DateCheckStatus.PENDING,
        "approved": DateCheckStatus.APPROVED,
        "rejected": DateCheckStatus.REJECTED,
        "auto": DateCheckStatus.AUTO_DECIDED,
    }
    qs = DateCheck.objects.all()
    if raw_status == "manual":
        # File de confirmation manuelle : MANUAL_REVIEW (OCR incertain) ET
        # PENDING (OCR tombé/interrompu avant décision). Sans PENDING, une
        # offre dont l'OCR est tombé restait invisible de l'admin alors que
        # le commerçant la voyait « en vérification » indéfiniment.
        # `apply_date_check_decision` accepte déjà ces deux statuts.
        qs = qs.filter(
            status__in=[DateCheckStatus.MANUAL_REVIEW, DateCheckStatus.PENDING]
        )
    elif raw_status in status_map:
        qs = qs.filter(status=status_map[raw_status])

    total = qs.count()
    date_checks = qs.order_by("-created_at", "-id")[skip:skip + limit]
    return Response(
        {
            "dateChecks": [date_check_to_dict(d) for d in date_checks],
            "pagination": pagination_meta(page, limit, total),
        }
    )


@api_view(["POST"])
def decide_date_check(request, check_id: str):
    claims = admin_claims(request)
    admin_id = claims.sub

    body = body_of(request)
    decision = body.get("decision")
    if decision not in ("APPROVE", "REJECT"):
        raise bad_request("decision doit être APPROVE ou REJECT.")
    note = body.get("note")
    if note is not None:
        if not isinstance(note, str) or len(note.strip()) > 1000:
            raise bad_request("String must contain at most 1000 character(s)")
        note = note.strip() or None

    updated = apply_date_check_decision(
        id_or_offer_id=check_id,
        approved=decision == "APPROVE",
        admin_id=admin_id,
        note=note,
        log_action="OCR_APPROVED" if decision == "APPROVE" else "OCR_REJECTED",
        log_target_type="DATE_CHECK",
    )
    return Response({"dateCheck": date_check_to_dict(updated)})


# ---------------------------------------------------------------------------
# Reviews (admin)
# ---------------------------------------------------------------------------
@api_view(["GET"])
def list_reviews(request):
    admin_claims(request)
    page, limit, skip = parse_pagination(request)
    shop_id = request.query_params.get("shopId")

    qs = Review.objects.all()
    if shop_id:
        qs = qs.filter(shop_id=str(shop_id))

    total = qs.count()
    reviews = qs.order_by("-created_at", "-id")[skip:skip + limit]
    return Response(
        {
            "reviews": [review_to_dict(r) for r in reviews],
            "pagination": pagination_meta(page, limit, total),
        }
    )


@api_view(["DELETE"])
def delete_review(request, review_id: str):
    claims = admin_claims(request)
    admin_id = claims.sub

    body = body_of(request)
    reason = body.get("reason")
    reason_text = (
        reason.strip()
        if isinstance(reason, str) and len(reason.strip()) <= 500
        else None
    )

    existing = Review.objects.filter(id=review_id).first()
    if existing is None:
        raise not_found("Avis introuvable.")

    shop_id = existing.shop_id
    with transaction.atomic():
        existing.delete()

        aggregate = Review.objects.filter(shop_id=shop_id).aggregate(
            avg=Avg("rating"), count=Count("id")
        )
        average_rating = round(float(aggregate["avg"] or 0), 2)
        total_reviews = int(aggregate["count"] or 0)

        ShopRating.objects.update_or_create(
            shop_id=shop_id,
            defaults={"average_rating": average_rating, "total_reviews": total_reviews},
        )

        ModerationLog.objects.create(
            actor_id=admin_id,
            actor_role="ADMIN",
            action="REVIEW_REMOVED",
            target_type="REVIEW",
            target_id=review_id,
            reason=reason_text,
        )

        transaction.on_commit(
            lambda: publish_trust_event(
                "shop.rating_updated",
                {
                    "shopId": shop_id,
                    "averageRating": js_number(average_rating),
                    "totalReviews": total_reviews,
                },
            )
        )

    return Response(
        {
            "deleted": True,
            "reviewId": review_id,
            "summary": {
                "shopId": shop_id,
                "averageRating": js_number(average_rating),
                "totalReviews": total_reviews,
            },
        }
    )
