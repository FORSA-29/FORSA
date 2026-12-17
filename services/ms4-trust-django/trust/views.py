"""
Public/merchant trust endpoints — Django translation of the Node
``review.controller.ts`` and ``report.controller.ts``.

Routes (mounted without trailing slash, like Express):

    GET  /api/reviews?shopId=&page=&limit=
    GET  /api/reviews/mine
    GET  /api/reviews/merchant/mine
    GET  /api/reviews/eligibility?shopId=
    POST /api/reviews
    POST /api/reports            (multipart, optional "photo" evidence)
    GET  /api/reports/mine
    GET  /api/reports/evidence/:filename   (ADMIN, plain view)
"""

from __future__ import annotations

import logging
from pathlib import Path

from django.conf import settings
from django.core.exceptions import SuspiciousFileOperation
from django.db import IntegrityError, connection, transaction
from django.db.models import Avg, Count
from django.http import FileResponse, HttpRequest, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import csrf_exempt
from rest_framework.decorators import api_view
from rest_framework.response import Response

from common.auth import require_admin, require_authentication, require_customer, require_role
from common.errors import ApiError, error_body
from common.values import iso_z, js_number
from trust.events import publish_trust_event
from trust.models import (
    DateCheckResult,
    EligibleReservation,
    EligibleReservationStatus,
    Report,
    ReportReason,
    ReportStatus,
    Review,
    ShopRating,
    VerificationRequest,
    VerificationStatus,
)
from trust.moderation import suspend_merchant_in_tx
from trust.presenters import report_to_dict, review_public_to_dict, review_to_dict
from trust.ratelimit import rate_limit
from trust.uploads import (
    MAX_EVIDENCE_BYTES,
    persist_validated_evidence,
    safe_evidence_path,
    validate_upload_metadata,
)

logger = logging.getLogger(__name__)


# ---------------------------------------------------------------------------
# Helpers (Node @forsa/common error parity)
# ---------------------------------------------------------------------------
def bad_request(message: str) -> ApiError:
    return ApiError(message, code="BAD_REQUEST", status=400)


def conflict(message: str) -> ApiError:
    return ApiError(message, code="CONFLICT", status=409)


def not_found(message: str) -> ApiError:
    return ApiError(message, code="NOT_FOUND", status=404)


def forbidden(message: str) -> ApiError:
    return ApiError(message, code="FORBIDDEN", status=403)


def unauthorized() -> ApiError:
    return ApiError("Unauthorized", code="UNAUTHORIZED", status=401)


def body_of(request) -> dict:
    data = request.data
    if isinstance(data, dict):
        return data
    try:
        return dict(data)
    except (TypeError, ValueError):
        return {}


def query_param(request, name: str) -> str:
    value = request.query_params.get(name)
    return "" if value is None else str(value)


def mask_display_name(full_name: str | None) -> str:
    cleaned = " ".join((full_name or "").split())
    if not cleaned:
        return "Client FORSA"
    parts = cleaned.split(" ")
    if len(parts) >= 2:
        return f"{parts[0]} {parts[-1][0].upper()}."
    return f"{parts[0][0].upper()}."


def _advisory_lock(key: str) -> None:
    """PostgreSQL per-shop lock serialising concurrent report creation."""
    if connection.vendor == "postgresql":
        with connection.cursor() as cursor:
            cursor.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", [key])


# ---------------------------------------------------------------------------
# Reviews
# ---------------------------------------------------------------------------
@rate_limit(
    int(getattr(settings, "REVIEW_RATE_LIMIT", 20)),
    "Trop de tentatives de publication d’avis. Veuillez réessayer plus tard.",
    bucket="reviews",
)
def _create_review_impl(request):
    claims = require_customer(request)
    customer_id = claims.sub
    if not customer_id:
        raise unauthorized()

    body = body_of(request)
    errors: list[str] = []

    shop_id = body.get("shopId")
    if not isinstance(shop_id, str) or len(shop_id) < 1:
        errors.append("shopId est requis.")

    offer_id = body.get("offerId")
    if offer_id is not None and not isinstance(offer_id, str):
        errors.append("offerId doit être une chaîne de caractères.")

    reservation_id = body.get("reservationId")
    if reservation_id is not None and not isinstance(reservation_id, str):
        errors.append("reservationId doit être une chaîne de caractères.")

    rating_raw = body.get("rating")
    rating: int | None = None
    if isinstance(rating_raw, bool) or rating_raw is None:
        errors.append("La note est requise.")
    else:
        try:
            rating_value = float(rating_raw)
        except (TypeError, ValueError):
            errors.append("La note doit être un nombre.")
        else:
            if not rating_value.is_integer():
                errors.append("La note doit être un entier.")
            elif rating_value < 1:
                errors.append("Note minimale : 1")
            elif rating_value > 5:
                errors.append("Note maximale : 5")
            else:
                rating = int(rating_value)

    comment = body.get("comment")
    if comment is not None:
        if not isinstance(comment, str):
            errors.append("comment doit être une chaîne de caractères.")
        else:
            comment = comment.strip() or None
            if comment is not None and len(comment) > 1000:
                errors.append("Commentaire limité à 1000 caractères.")

    if errors:
        raise bad_request(", ".join(errors))

    eligible_qs = EligibleReservation.objects.filter(
        customer_id=customer_id,
        shop_id=shop_id,
        picked_up=True,
        status=EligibleReservationStatus.PICKED_UP,
    )
    if reservation_id:
        eligible_qs = eligible_qs.filter(reservation_id=reservation_id)
    if offer_id:
        # Avis par article : la réservation utilisée doit être celle de
        # l'article commenté, pas un autre produit du même commerçant.
        eligible_qs = eligible_qs.filter(offer_id=offer_id)
    eligible_list = list(eligible_qs.order_by("-completed_at", "-created_at"))

    if not eligible_list:
        raise forbidden(
            "Vous devez avoir retiré ce produit dans cette boutique pour publier un avis."
            if offer_id
            else "Vous devez avoir retiré une commande dans cette boutique pour publier un avis."
        )

    reviewed_ids = set(
        Review.objects.filter(
            customer_id=customer_id,
            reservation_id__in=[e.reservation_id for e in eligible_list],
        ).values_list("reservation_id", flat=True)
    )
    target = next((e for e in eligible_list if e.reservation_id not in reviewed_ids), None)

    if target is None:
        raise conflict(
            "Un avis a déjà été publié pour ce produit."
            if offer_id
            else "Un avis a déjà été publié pour votre retrait dans cette boutique."
        )

    customer_name = (
        target.customer_name
        or claims.full_name
        or (claims.email.split("@")[0] if claims.email else None)
        or "Client FORSA"
    )

    created_review: Review | None = None
    average_rating = float(rating)
    total_reviews = 1
    # Résumé renvoyé au client : boutique entière, ou article seul quand
    # l'avis est publié depuis la page d'un produit (offerId fourni).
    response_average_rating = float(rating)
    response_total_reviews = 1
    response_offer_id = offer_id or target.offer_id
    try:
        with transaction.atomic():
            created_review = Review.objects.create(
                reservation_id=target.reservation_id,
                customer_id=customer_id,
                customer_name=customer_name,
                shop_id=shop_id,
                offer_id=offer_id or target.offer_id,
                rating=rating,
                comment=comment,
            )
            aggregate = Review.objects.filter(shop_id=shop_id).aggregate(
                avg=Avg("rating"), count=Count("id")
            )
            average_rating = round(float(aggregate["avg"] if aggregate["avg"] is not None else rating), 2)
            total_reviews = int(aggregate["count"] or 0)
            ShopRating.objects.update_or_create(
                shop_id=shop_id,
                defaults={"average_rating": average_rating, "total_reviews": total_reviews},
            )
            response_average_rating = average_rating
            response_total_reviews = total_reviews
            if offer_id:
                offer_agg = Review.objects.filter(
                    shop_id=shop_id, offer_id=offer_id
                ).aggregate(avg=Avg("rating"), count=Count("id"))
                response_average_rating = round(
                    float(offer_agg["avg"] if offer_agg["avg"] is not None else rating), 2
                )
                response_total_reviews = int(offer_agg["count"] or 0)
            review_id = created_review.id
            review_offer_id = created_review.offer_id
            review_created_at = created_review.created_at

            def _publish_review_events():
                publish_trust_event(
                    "review.created",
                    {
                        "reviewId": review_id,
                        "shopId": shop_id,
                        "offerId": review_offer_id,
                        "customerId": customer_id,
                        "rating": rating,
                        "createdAt": iso_z(review_created_at),
                    },
                )
                publish_trust_event(
                    "shop.rating_updated",
                    {
                        "shopId": shop_id,
                        "averageRating": average_rating,
                        "totalReviews": total_reviews,
                    },
                )

            transaction.on_commit(_publish_review_events)
    except IntegrityError:
        raise conflict("Un avis a déjà été publié pour cette réservation.")

    assert created_review is not None
    summary_payload: dict = {
        "shopId": shop_id,
        "averageRating": js_number(response_average_rating),
        "totalReviews": response_total_reviews,
    }
    if offer_id:
        summary_payload["offerId"] = response_offer_id
    return Response(
        {
            "review": {
                "id": created_review.id,
                "shopId": created_review.shop_id,
                "offerId": created_review.offer_id,
                "rating": created_review.rating,
                "comment": created_review.comment,
                "createdAt": iso_z(created_review.created_at),
                "displayName": mask_display_name(created_review.customer_name),
            },
            "summary": summary_payload,
        },
        status=201,
    )


def _get_shop_reviews_impl(request):
    shop_id = query_param(request, "shopId").strip()
    if not shop_id:
        raise bad_request("Le paramètre query shopId est requis.")
    # Page article : ne montrer que les avis de CE produit, pas ceux des
    # autres articles du même commerçant. Sans offerId : avis de la boutique.
    offer_id = query_param(request, "offerId").strip()

    try:
        page = max(1, int(query_param(request, "page") or "1"))
    except ValueError:
        page = 1
    try:
        limit = min(50, max(1, int(query_param(request, "limit") or "10")))
    except ValueError:
        limit = 10

    qs = Review.objects.filter(shop_id=shop_id)
    if offer_id:
        qs = qs.filter(offer_id=offer_id)
    qs = qs.order_by("-created_at", "-id")
    total = qs.count()
    reviews = list(qs[(page - 1) * limit:(page - 1) * limit + limit])

    if offer_id:
        agg = qs.aggregate(avg=Avg("rating"), count=Count("id"))
        summary_payload: dict = {
            "shopId": shop_id,
            "offerId": offer_id,
            "averageRating": round(float(agg["avg"] or 0), 2),
            "totalReviews": int(agg["count"] or 0),
        }
    else:
        rating_summary = ShopRating.objects.filter(shop_id=shop_id).first()
        summary_payload = {
            "shopId": shop_id,
            "averageRating": js_number(rating_summary.average_rating) if rating_summary else 0,
            "totalReviews": rating_summary.total_reviews if rating_summary else total,
        }

    return Response(
        {
            "reviews": [
                review_public_to_dict(r, mask_display_name(r.customer_name)) for r in reviews
            ],
            "summary": summary_payload,
            "pagination": {
                "page": page,
                "limit": limit,
                "total": total,
                "totalPages": max(1, -(-total // limit)) if limit else 1,
            },
        }
    )


@api_view(["GET", "POST"])
def reviews_collection(request):
    """Single route for GET (public list) + POST (create) on /api/reviews."""
    if request.method == "POST":
        return _create_review_impl(request)
    return _get_shop_reviews_impl(request)


# Backwards-compatible aliases (plain impl functions).
create_review = _create_review_impl
get_shop_reviews = _get_shop_reviews_impl


@api_view(["GET"])
def get_my_reviews(request):
    claims = require_authentication(request)
    if not claims.sub:
        raise unauthorized()
    reviews = Review.objects.filter(customer_id=claims.sub).order_by("-created_at", "-id")
    return Response({"reviews": [review_to_dict(r) for r in reviews]})


@api_view(["GET"])
def get_my_shop_reviews(request):
    claims = require_role(request, "MERCHANT", "ADMIN")
    user_id = claims.sub
    if not user_id:
        raise unauthorized()

    is_admin = claims.role == "ADMIN"
    requested_shop_id = query_param(request, "shopId").strip()

    dossier_qs = VerificationRequest.objects.filter(shop_id=claims.shop_id) if claims.shop_id else VerificationRequest.objects.filter(user_id=user_id)
    dossier = dossier_qs.first()

    own_shop_id = claims.shop_id or (dossier.shop_id if dossier else "")
    shop_id = own_shop_id

    if is_admin and requested_shop_id:
        shop_id = requested_shop_id
    elif requested_shop_id and own_shop_id and requested_shop_id != own_shop_id:
        raise forbidden("Vous ne pouvez consulter que les avis de votre propre boutique.")

    if not shop_id:
        raise not_found("Aucune boutique associée à ce compte commerçant.")

    if not is_admin:
        if dossier is None or dossier.suspended_at is not None or dossier.status != VerificationStatus.APPROVED:
            raise forbidden(
                "Votre boutique doit être approuvée et active pour consulter les avis reçus."
            )

    reviews = list(Review.objects.filter(shop_id=shop_id).order_by("-created_at", "-id"))
    rating_summary = ShopRating.objects.filter(shop_id=shop_id).first()

    breakdown = [
        {"stars": stars, "count": sum(1 for r in reviews if r.rating == stars)}
        for stars in (5, 4, 3, 2, 1)
    ]

    return Response(
        {
            "shopId": shop_id,
            "reviews": [
                review_public_to_dict(r, mask_display_name(r.customer_name)) for r in reviews
            ],
            "summary": {
                "shopId": shop_id,
                "averageRating": js_number(rating_summary.average_rating) if rating_summary else 0,
                "totalReviews": rating_summary.total_reviews if rating_summary else len(reviews),
            },
            "breakdown": breakdown,
        }
    )


@api_view(["GET"])
def check_eligibility(request):
    claims = require_authentication(request)
    customer_id = claims.sub
    if not customer_id:
        raise unauthorized()

    shop_id = query_param(request, "shopId").strip()
    if not shop_id:
        raise bad_request("Le paramètre query shopId est requis.")

    # Optional per-article scope: one review per picked-up reservation
    # (article), not one per shop. When reservationId and/or offerId is
    # given, eligibility reflects that article only — avoir commenté un
    # autre produit du même commerçant ne bloque pas celui-ci.
    # reviewedReservationIds still lists every reviewed article of the shop
    # so the UI can mark each card.
    reservation_id = query_param(request, "reservationId").strip()
    offer_id = query_param(request, "offerId").strip()

    picked_up = list(
        EligibleReservation.objects.filter(
            customer_id=customer_id,
            shop_id=shop_id,
            picked_up=True,
            status=EligibleReservationStatus.PICKED_UP,
        ).order_by("-completed_at", "-created_at")
    )
    reviewed_set = set(
        Review.objects.filter(customer_id=customer_id, shop_id=shop_id).values_list(
            "reservation_id", flat=True
        )
    )
    existing_report = Report.objects.filter(
        reporter_id=customer_id, shop_id=shop_id, status=ReportStatus.OPEN
    ).first()

    available = [r for r in picked_up if r.reservation_id not in reviewed_set]
    reviewed_ids = [r.reservation_id for r in picked_up if r.reservation_id in reviewed_set]

    if reservation_id or offer_id:
        scoped_picked_up = picked_up
        if offer_id:
            scoped_picked_up = [r for r in scoped_picked_up if r.offer_id == offer_id]
        if reservation_id:
            scoped_picked_up = [r for r in scoped_picked_up if r.reservation_id == reservation_id]
        scoped_available = [r for r in scoped_picked_up if r.reservation_id not in reviewed_set]
        payload: dict = {
            "shopId": shop_id,
            "hasPickedUp": len(scoped_picked_up) > 0,
            "canReview": len(scoped_available) > 0,
            "canReport": len(scoped_picked_up) > 0 and existing_report is None,
            "alreadyReported": existing_report is not None,
            "eligibleReservationIds": [r.reservation_id for r in scoped_available],
            "reviewedReservationIds": reviewed_ids,
        }
        if reservation_id:
            payload["reservationId"] = reservation_id
        if offer_id:
            payload["offerId"] = offer_id
        return Response(payload)

    return Response(
        {
            "shopId": shop_id,
            "hasPickedUp": len(picked_up) > 0,
            "canReview": len(available) > 0,
            "canReport": len(picked_up) > 0 and existing_report is None,
            "alreadyReported": existing_report is not None,
            "eligibleReservationIds": [r.reservation_id for r in available],
            "reviewedReservationIds": reviewed_ids,
        }
    )


# ---------------------------------------------------------------------------
# Reports
# ---------------------------------------------------------------------------
_REPORT_REASONS = {choice.value for choice in ReportReason}


@api_view(["POST"])
@rate_limit(
    int(getattr(settings, "REPORT_RATE_LIMIT", 10)),
    "Trop de signalements envoyés. Veuillez patienter avant de réessayer.",
    bucket="reports",
)
def create_report(request):
    claims = require_customer(request)
    reporter_id = claims.sub
    if not reporter_id:
        raise unauthorized()

    # Multer parity: file metadata/size are rejected before the controller.
    photo = request.FILES.get("photo") if hasattr(request, "FILES") else None
    photo_bytes: bytes | None = None
    if photo is not None:
        validate_upload_metadata(photo.name, photo.content_type)
        if photo.size > MAX_EVIDENCE_BYTES:
            raise ApiError(
                "La taille du fichier dépasse la limite autorisée (5 Mo maximum).",
                code="FILE_TOO_LARGE",
                status=413,
            )
        photo_bytes = photo.read()

    body = body_of(request)
    errors: list[str] = []

    shop_id = body.get("shopId")
    if not isinstance(shop_id, str) or len(shop_id) < 1:
        errors.append("shopId est requis.")

    offer_id = body.get("offerId")
    if offer_id is not None and not isinstance(offer_id, str):
        errors.append("offerId doit être une chaîne de caractères.")

    reservation_id = body.get("reservationId")
    if reservation_id is not None and not isinstance(reservation_id, str):
        errors.append("reservationId doit être une chaîne de caractères.")

    reason = body.get("reason")
    if reason not in _REPORT_REASONS:
        errors.append("reason doit être l'une des valeurs autorisées.")

    description_raw = body.get("description")
    description = description_raw.strip() if isinstance(description_raw, str) else ""
    if not isinstance(description_raw, str) or len(description) < 10:
        errors.append("Veuillez décrire l’anomalie (minimum 10 caractères).")
    elif len(description) > 2000:
        errors.append("String must contain at most 2000 character(s)")

    if errors:
        raise bad_request(", ".join(errors))

    eligible_qs = EligibleReservation.objects.filter(
        customer_id=reporter_id,
        shop_id=shop_id,
        picked_up=True,
        status=EligibleReservationStatus.PICKED_UP,
    )
    if reservation_id:
        eligible_qs = eligible_qs.filter(reservation_id=reservation_id)
    eligible = eligible_qs.order_by("-completed_at", "-created_at").first()

    if eligible is None:
        raise forbidden(
            "Seuls les clients ayant effectué et validé un retrait chez ce commerçant "
            "peuvent soumettre un signalement."
        )

    saved_path: Path | None = None
    photo_url: str | None = None
    threshold = int(getattr(settings, "REPORT_SUSPENSION_THRESHOLD", 5))

    try:
        if photo_bytes:
            filename, saved_path = persist_validated_evidence(photo_bytes)
            photo_url = f"/api/reports/evidence/{filename}"

        created_report: Report | None = None
        distinct_count = 0
        auto_suspended = False

        with transaction.atomic():
            _advisory_lock(str(shop_id))

            existing_open = Report.objects.filter(
                reporter_id=reporter_id, shop_id=shop_id, status=ReportStatus.OPEN
            ).first()
            if existing_open is not None:
                raise conflict("Vous avez déjà un signalement en cours pour cette boutique.")

            created_report = Report.objects.create(
                shop_id=shop_id,
                offer_id=offer_id or eligible.offer_id,
                reservation_id=reservation_id or eligible.reservation_id,
                reporter_id=reporter_id,
                reporter_email=claims.email or eligible.customer_email,
                reporter_name=claims.full_name or eligible.customer_name,
                reason=reason,
                description=description,
                photo_url=photo_url,
                status=ReportStatus.OPEN,
            )

            from trust.models import Sanction, SanctionType

            last_reactivation = (
                Sanction.objects.filter(target_id=shop_id, type=SanctionType.REACTIVATION)
                .order_by("-created_at")
                .first()
            )
            open_qs = Report.objects.filter(shop_id=shop_id, status=ReportStatus.OPEN)
            if last_reactivation is not None:
                open_qs = open_qs.filter(created_at__gt=last_reactivation.created_at)
            distinct_count = open_qs.values("reporter_id").distinct().count()

            suspension_payload = None
            if distinct_count >= threshold:
                suspension = suspend_merchant_in_tx(
                    shop_id=str(shop_id),
                    reason=f"THRESHOLD_EXCEEDED_{threshold}_REPORTS",
                    actor_id="SYSTEM",
                    actor_role="SYSTEM",
                    automatic=True,
                    total_reports=distinct_count,
                )
                auto_suspended = not suspension.already_suspended
                suspension_payload = suspension.event_payload

            if suspension_payload:
                payload_copy = dict(suspension_payload)
                transaction.on_commit(
                    lambda payload=payload_copy: publish_trust_event(
                        "merchant.suspended", payload
                    )
                )

        assert created_report is not None
        return Response(
            {
                "report": report_to_dict(created_report),
                "distinctReportsCount": distinct_count,
                "suspensionThreshold": threshold,
                "merchantAutoSuspended": auto_suspended,
            },
            status=201,
        )
    except Exception:
        # Remove orphan file if validation/transaction failed (Node parity).
        if saved_path is not None:
            try:
                saved_path.unlink(missing_ok=True)
            except OSError:
                pass
        raise


@api_view(["GET"])
def get_my_reports(request):
    claims = require_authentication(request)
    reporter_id = claims.sub
    if not reporter_id:
        raise unauthorized()
    reports = Report.objects.filter(reporter_id=reporter_id).order_by("-created_at", "-id")
    return Response({"reports": [report_to_dict(r) for r in reports]})


@csrf_exempt
def get_evidence_file(request: HttpRequest, filename: str):
    """GET /api/reports/evidence/:filename — ADMIN only (plain view)."""
    try:
        from common.auth import verify_ms1_jwt

        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            raise unauthorized()
        claims = verify_ms1_jwt(auth_header[7:])
        if claims.role != "ADMIN":
            raise forbidden(f"Role '{claims.role}' cannot access this resource.")

        try:
            file_path = safe_evidence_path(filename)
        except SuspiciousFileOperation:
            raise not_found("Preuve introuvable.")

        response = FileResponse(
            open(file_path, "rb"),
            as_attachment=True,
            filename=file_path.name,
        )
        response["X-Content-Type-Options"] = "nosniff"
        return response
    except ApiError as exc:
        return JsonResponse(
            error_body(exc.code, exc.message, exc.details),
            status=exc.status,
        )


@csrf_exempt
@api_view(["POST"])
def internal_verify_offer_date(request):
    """POST /internal/ocr/verify — OCR synchrone borné à 5s appelé par MS2."""
    import base64

    from common.auth import require_internal_key
    from trust.ocr_pipeline import process_offer_verification

    require_internal_key(request)
    body = body_of(request)
    offer_id = body.get("offerId")
    if not isinstance(offer_id, str) or not offer_id.strip():
        raise bad_request("offerId requis.")

    image_bytes = None
    raw_b64 = body.get("imageBase64")
    if isinstance(raw_b64, str) and raw_b64.strip():
        try:
            image_bytes = base64.b64decode(raw_b64, validate=True)
        except Exception:
            image_bytes = None

    timeout_raw = body.get("timeoutSeconds")
    timeout_seconds = None
    if isinstance(timeout_raw, (int, float)) and timeout_raw > 0:
        timeout_seconds = float(timeout_raw)

    result = process_offer_verification(
        body,
        event_id=body.get("verificationEventId"),
        event_type="offer.needs_verification",
        image_bytes=image_bytes,
        timeout_seconds=timeout_seconds,
        publish_events=True,
        sync_ms2=False,
    )
    return Response(result or {"status": "MANUAL_REVIEW", "result": "UNCERTAIN"})
