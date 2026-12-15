"""
JSON presenters — reproduce the exact Node/Prisma response shapes.

Prisma serialises rows with camelCase keys and ISO-8601 dates; these
presenters emit the same keys/values from Django model instances.
"""

from __future__ import annotations

from common.values import iso_z, js_number


def verification_request_to_dict(m) -> dict:
    return {
        "id": m.id,
        "shopId": m.shop_id,
        "userId": m.user_id,
        "shopName": m.shop_name,
        "address": m.address,
        "latitude": m.latitude,
        "longitude": m.longitude,
        "phone": m.phone,
        "documents": m.documents if m.documents is not None else [],
        "documentsCount": m.documents_count,
        "status": m.status,
        "rejectionReason": m.rejection_reason,
        "suspendedAt": iso_z(m.suspended_at),
        "suspensionReason": m.suspension_reason,
        "decidedBy": m.decided_by,
        "decidedAt": iso_z(m.decided_at),
        "createdAt": iso_z(m.created_at),
        "updatedAt": iso_z(m.updated_at),
    }


def report_to_dict(r) -> dict:
    return {
        "id": r.id,
        "shopId": r.shop_id,
        "offerId": r.offer_id,
        "reservationId": r.reservation_id,
        "reporterId": r.reporter_id,
        "reporterEmail": r.reporter_email,
        "reporterName": r.reporter_name,
        "reason": r.reason,
        "description": r.description,
        "photoUrl": r.photo_url,
        "status": r.status,
        "resolutionNote": r.resolution_note,
        "resolvedBy": r.resolved_by,
        "resolvedAt": iso_z(r.resolved_at),
        "createdAt": iso_z(r.created_at),
        "updatedAt": iso_z(r.updated_at),
    }


def sanction_to_dict(s) -> dict:
    return {
        "id": s.id,
        "targetType": s.target_type,
        "targetId": s.target_id,
        "userId": s.user_id,
        "type": s.type,
        "reason": s.reason,
        "automatic": s.automatic,
        "reportCount": s.report_count,
        "issuedBy": s.issued_by,
        "active": s.active,
        "liftedBy": s.lifted_by,
        "liftedAt": iso_z(s.lifted_at),
        "createdAt": iso_z(s.created_at),
    }


def moderation_log_to_dict(log) -> dict:
    return {
        "id": log.id,
        "actorId": log.actor_id,
        "actorRole": log.actor_role,
        "action": log.action,
        "targetType": log.target_type,
        "targetId": log.target_id,
        "reason": log.reason,
        "metadata": log.metadata,
        "createdAt": iso_z(log.created_at),
    }


def date_check_to_dict(d) -> dict:
    return {
        "id": d.id,
        "offerId": d.offer_id,
        "shopId": d.shop_id,
        "verificationEventId": d.verification_event_id,
        "title": d.title,
        "typedDate": d.typed_date,
        "photoUrl": d.photo_url,
        "extractedDate": d.extracted_date,
        "rawOcrText": d.raw_ocr_text,
        "confidence": js_number(d.confidence) if d.confidence is not None else None,
        "result": d.result,
        "status": d.status,
        "decidedBy": d.decided_by,
        "decisionNote": d.decision_note,
        "decidedAt": iso_z(d.decided_at),
        "createdAt": iso_z(d.created_at),
        "updatedAt": iso_z(d.updated_at),
    }


def review_to_dict(r) -> dict:
    return {
        "id": r.id,
        "reservationId": r.reservation_id,
        "customerId": r.customer_id,
        "customerName": r.customer_name,
        "shopId": r.shop_id,
        "offerId": r.offer_id,
        "rating": r.rating,
        "comment": r.comment,
        "createdAt": iso_z(r.created_at),
        "updatedAt": iso_z(r.updated_at),
    }


def review_public_to_dict(r, display_name: str) -> dict:
    """Public review shape used by shop/merchant review listings."""
    return {
        "id": r.id,
        "shopId": r.shop_id,
        "offerId": r.offer_id,
        "rating": r.rating,
        "comment": r.comment,
        "createdAt": iso_z(r.created_at),
        "displayName": display_name,
    }


def shop_rating_to_dict(s) -> dict:
    return {
        "shopId": s.shop_id,
        "averageRating": js_number(s.average_rating),
        "totalReviews": s.total_reviews,
        "updatedAt": iso_z(s.updated_at),
    }
