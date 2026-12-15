"""Sérialisation camelCase des boutiques et documents."""
from __future__ import annotations

from accounts.serializers import iso


def shop_dict(shop, *, documents=None) -> dict:
    payload = {
        "id": str(shop.id),
        "userId": str(shop.user_id),
        "name": shop.name,
        "description": shop.description,
        "category": shop.category,
        "registryNumber": shop.registry_number,
        "address": shop.address,
        "latitude": shop.latitude,
        "longitude": shop.longitude,
        "phone": shop.phone,
        "openingHours": shop.opening_hours,
        "logoUrl": shop.logo_url,
        "verificationStatus": shop.verification_status,
        "rejectReason": shop.reject_reason,
        "suspensionReason": shop.suspension_reason,
        "createdAt": iso(shop.created_at),
        "updatedAt": iso(shop.updated_at),
    }
    if documents is not None:
        payload["documents"] = documents
    return payload


def document_brief(doc) -> dict:
    return {
        "id": str(doc.id),
        "type": doc.type,
        "originalName": doc.original_name,
        "mimeType": doc.mime_type,
        "size": doc.size,
        "status": doc.status,
        "createdAt": iso(doc.created_at),
    }


def document_uploaded(doc) -> dict:
    return {
        "id": str(doc.id),
        "type": doc.type,
        "status": doc.status,
        "uploadedAt": iso(doc.created_at),
    }


def document_full(doc) -> dict:
    return {
        "id": str(doc.id),
        "shopId": str(doc.shop_id),
        "type": doc.type,
        "status": doc.status,
        "reason": doc.reason,
        "originalName": doc.original_name,
        "filename": doc.filename,
        "mimeType": doc.mime_type,
        "size": doc.size,
        "fileUrl": doc.file_url or f"/api/shops/{doc.shop_id}/documents/{doc.id}",
        "storagePath": doc.storage_path,
        "createdAt": iso(doc.created_at),
        "updatedAt": iso(doc.updated_at),
    }
