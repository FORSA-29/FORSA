"""Boutiques : création, modification, justificatifs, modération et géocodage."""
from __future__ import annotations

import logging
import re
import uuid
from pathlib import Path

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from django.db import transaction
from django.http import HttpResponse
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User, log_audit
from authentication.services_session import client_ip
from ops.auth import IsAdmin, IsAuthenticated
from ops.errors import BadRequestError, ConflictError, NotFoundError
from ops.events import bus
from ops.files import validate_document
from ops.geocoder import GeocoderError, geocoder
from shops.models import DocumentStatus, DocumentType, Shop, ShopDocument, ShopStatus
from shops.serializers import (
    document_brief,
    document_full,
    document_uploaded,
    shop_dict,
)

logger = logging.getLogger(__name__)

DOC_FIELD_MAP = {
    "commercial_register": DocumentType.COMMERCIAL_REGISTER,
    "tax_id": DocumentType.TAX_ID,
    "storefront": DocumentType.STOREFRONT,
}
_URL_RE = re.compile(r"^[a-zA-Z0-9_-]+$")


def _publish(name: str, payload: dict) -> None:
    try:
        bus.publish(name, payload)
    except Exception as exc:  # noqa: BLE001
        logger.warning("[MS1-Shop] Publication %s impossible: %s", name, exc)


def _number(value, label: str, minimum: float, maximum: float) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError) as exc:
        raise BadRequestError(f"{label} doit être un nombre.") from exc
    if not minimum <= number <= maximum:
        raise BadRequestError(f"{label} doit être compris entre {minimum} et {maximum}.")
    return number


def _optional_string(data: dict, key: str) -> str | None:
    value = data.get(key)
    if value is None:
        return None
    if not isinstance(value, str):
        raise BadRequestError(f"{key} doit être une chaîne de caractères.")
    return value


def _validate_shop_payload(data: dict, *, partial: bool) -> dict:
    result: dict[str, object] = {}

    if not partial or "name" in data:
        name = data.get("name")
        if not isinstance(name, str) or len(name.strip()) < 2:
            raise BadRequestError("Le nom du commerce est requis")
        result["name"] = name.strip()

    if not partial or "address" in data:
        address = data.get("address")
        if not isinstance(address, str) or len(address.strip()) < 5:
            raise BadRequestError("L adresse est requise")
        result["address"] = address.strip()

    if not partial or "phone" in data:
        phone = data.get("phone")
        if not isinstance(phone, str) or len(phone.strip()) < 8:
            raise BadRequestError("Le téléphone de contact est requis")
        result["phone"] = phone.strip()

    for key, field in (
        ("description", "description"),
        ("category", "category"),
        ("registryNumber", "registry_number"),
        ("logoUrl", "logo_url"),
    ):
        if key in data:
            value = _optional_string(data, key)
            if key == "logoUrl" and value:
                try:
                    URLValidator(schemes=["http", "https"])(value)
                except ValidationError as exc:
                    raise BadRequestError("logoUrl doit être une URL HTTP(S) valide.") from exc
            result[field] = value

    if "openingHours" in data:
        opening = data.get("openingHours")
        if opening is not None and not isinstance(opening, (dict, str)):
            raise BadRequestError("openingHours doit être un objet JSON, une chaîne ou null.")
        result["opening_hours"] = opening

    has_lat = data.get("latitude") is not None
    has_lng = data.get("longitude") is not None
    if has_lat != has_lng:
        raise BadRequestError(
            "Latitude et longitude doivent être toutes deux renseignées ou toutes deux absentes."
        )
    if has_lat and has_lng:
        result["latitude"] = _number(data.get("latitude"), "latitude", -90, 90)
        result["longitude"] = _number(data.get("longitude"), "longitude", -180, 180)
    elif not partial or ("latitude" in data or "longitude" in data):
        result["latitude"] = None
        result["longitude"] = None

    return result


def _try_geocode(address: str, user_id) -> tuple[float, float] | None:
    if not address or getattr(settings, "IS_TEST", False):
        return None
    try:
        coords = geocoder.geocode(address, str(user_id))
        return float(coords["latitude"]), float(coords["longitude"])
    except (GeocoderError, KeyError, TypeError, ValueError) as exc:
        logger.info("[MS1-Shop] Géocodage différé impossible pour %r: %s", address, exc)
        return None


def _mapped_status(shop: Shop) -> str:
    if shop.verification_status == ShopStatus.APPROVED:
        return "ACTIVE"
    if shop.verification_status == ShopStatus.PENDING:
        return "CLOSED"
    return shop.verification_status


class ShopCollectionView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")
        if Shop.objects.filter(user_id=user.id).exists():
            raise ConflictError("Une boutique est déjà associée à ce compte commerçant.")

        payload = _validate_shop_payload(request.data, partial=False)
        if payload.get("latitude") is None and payload.get("longitude") is None:
            coords = _try_geocode(str(payload.get("address") or ""), user.id)
            if coords is not None:
                payload["latitude"], payload["longitude"] = coords
        with transaction.atomic():
            shop = Shop.objects.create(user_id=user.id, **payload)
            roles = list(user.roles or [])
            if "MERCHANT" not in roles:
                roles.append("MERCHANT")
            if "ADMIN" not in (user.roles or []) and "ADMIN" in roles:
                roles = [role for role in roles if role != "ADMIN"]
            User.objects.filter(id=user.id).update(roles=roles, active_mode="merchant")
            user.roles = roles
            user.sync_groups()
            log_audit(
                user_id=str(user.id),
                action="SHOP_CREATED",
                ip_address=client_ip(request),
                user_agent=request.META.get("HTTP_USER_AGENT"),
                metadata={
                    "shopId": str(shop.id),
                    "shopName": shop.name,
                    "assignedRole": "MERCHANT",
                },
            )

        _publish(
            "shop.created",
            {
                "shopId": str(shop.id),
                "merchantId": str(shop.user_id),
                "userId": str(shop.user_id),
                "name": shop.name,
                "address": shop.address,
                "latitude": shop.latitude,
                "longitude": shop.longitude,
                "phone": shop.phone,
                "status": shop.verification_status,
            },
        )
        return Response({"shop": shop_dict(shop)}, status=201)


class MyShopView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        return ShopCollectionView().post(request)

    def get(self, request):
        shop = Shop.objects.filter(user_id=request.user.id).first()
        if shop is None:
            raise NotFoundError("Aucune boutique trouvée pour ce compte commerçant.")
        documents = [document_brief(doc) for doc in shop.documents.order_by("-created_at")]
        return Response({"shop": shop_dict(shop, documents=documents)})

    def put(self, request):
        shop = Shop.objects.filter(user_id=request.user.id).first()
        if shop is None:
            raise NotFoundError("Boutique non trouvée.")

        payload = _validate_shop_payload(request.data, partial=True)
        location_cleared = False

        # Effacement explicite des coordonnées (latitude/longitude nulles,
        # validées par paire) : même contrat que le géocodage en échec
        # ci-dessous — MS2 doit savoir qu'il faut vider son snapshot.
        if "latitude" in request.data and request.data.get("latitude") is None:
            location_cleared = True

        if "latitude" not in request.data and "longitude" not in request.data:
            new_address = payload.get("address")
            if isinstance(new_address, str) and new_address != (shop.address or "").strip():
                coords = _try_geocode(new_address, request.user.id)
                if coords is not None:
                    payload["latitude"], payload["longitude"] = coords
                else:
                    payload["latitude"] = None
                    payload["longitude"] = None
                    location_cleared = True

        for field, value in payload.items():
            setattr(shop, field, value)
        shop.save()

        _publish(
            "shop.updated",
            {
                "shopId": str(shop.id),
                "merchantId": str(shop.user_id),
                "userId": str(shop.user_id),
                "name": shop.name,
                "address": shop.address,
                "latitude": shop.latitude,
                "longitude": shop.longitude,
                "locationCleared": location_cleared,
                "phone": shop.phone,
                "status": _mapped_status(shop),
                "shopStatus": shop.verification_status,
            },
        )
        return Response({"shop": shop_dict(shop)})


class ShopVerificationView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        shop = Shop.objects.filter(user_id=request.user.id).first()
        if shop is None:
            raise NotFoundError("Aucune boutique trouvée pour ce compte.")
        return Response(
            {
                "status": shop.verification_status,
                "rejectReason": shop.reject_reason,
                "submittedAt": shop.created_at.isoformat().replace("+00:00", "Z"),
            }
        )


class MyDocumentsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        shop = Shop.objects.filter(user_id=request.user.id).first()
        if shop is None:
            raise NotFoundError("Aucune boutique trouvée pour ce compte.")
        documents = [
            {
                "id": str(doc.id),
                "type": doc.type,
                "status": doc.status,
                "reason": doc.reason,
                "uploadedAt": doc.created_at.isoformat().replace("+00:00", "Z"),
                "originalName": doc.original_name,
                "size": doc.size,
            }
            for doc in shop.documents.order_by("-created_at")
        ]
        return Response({"documents": documents})

    def post(self, request):
        shop = Shop.objects.filter(user_id=request.user.id).first()
        if shop is None:
            raise NotFoundError(
                "Veuillez créer votre boutique avant de téléverser les pièces justificatives."
            )

        uploaded = request.FILES
        if not uploaded:
            raise BadRequestError(
                "Aucun document fourni. Les pièces requises sont: "
                "commercial_register, tax_id, storefront."
            )

        prepared: list[tuple[str, tuple[bytes, str | None, object]]] = []
        for field_name in DOC_FIELD_MAP:
            file_obj = uploaded.get(field_name)
            if file_obj is None:
                continue
            data = file_obj.read()
            valid, detected_mime, error = validate_document(data)
            if not valid:
                raise BadRequestError(f"Fichier {field_name} invalide : {error}")
            prepared.append((field_name, (data, detected_mime, file_obj)))

        if not prepared:
            raise BadRequestError(
                "Aucun document fourni. Les pièces requises sont: "
                "commercial_register, tax_id, storefront."
            )

        created = []
        created_docs = []
        with transaction.atomic():
            for field_name, (data, detected_mime, file_obj) in prepared:
                doc_type = DOC_FIELD_MAP[field_name]
                ShopDocument.objects.filter(shop_id=shop.id, type=doc_type).delete()
                original_name = getattr(file_obj, "name", None) or f"{doc_type.lower()}.pdf"
                content_type = getattr(file_obj, "content_type", None) or "application/octet-stream"
                doc = ShopDocument.objects.create(
                    shop_id=shop.id,
                    type=doc_type,
                    filename=original_name,
                    original_name=original_name,
                    mime_type=detected_mime or content_type,
                    size=len(data),
                    file_url=None,
                    storage_path=f"db://{shop.id}/{doc_type}",
                    file_data=data,
                    status=DocumentStatus.SUBMITTED,
                )
                created.append(document_uploaded(doc))
                created_docs.append(doc)

        submit_payload = {
            "shopId": str(shop.id),
            "merchantId": str(shop.user_id),
            "userId": str(shop.user_id),
            "name": shop.name,
            "documentsCount": len(created),
            # MS4 conserve un snapshot des pièces ; le téléchargement réel passe
            # ensuite par GET /api/shops/<shopId>/documents/<id>.
            "documents": [
                {
                    "id": str(doc.id),
                    "type": doc.type,
                    "fileUrl": f"/api/shops/{shop.id}/documents/{doc.id}",
                    "originalName": doc.original_name,
                    "size": doc.size,
                }
                for doc in created_docs
            ],
        }
        _publish("merchant.submitted", submit_payload)
        _publish("shop.documents_uploaded", submit_payload)

        return Response(
            {
                "message": "Pièces justificatives enregistrées avec succès.",
                "documents": created,
            },
            status=201,
        )


class PublicShopView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request, shop_id):
        shop = Shop.objects.filter(id=shop_id).first()
        if shop is None:
            raise NotFoundError("Boutique non trouvée.")
        return Response(
            {
                "shop": {
                    "id": str(shop.id),
                    "name": shop.name,
                    "description": shop.description,
                    "category": shop.category,
                    "registryNumber": shop.registry_number,
                    "address": shop.address,
                    "latitude": shop.latitude,
                    "longitude": shop.longitude,
                    "phone": shop.phone,
                    "logoUrl": shop.logo_url,
                    "verificationStatus": shop.verification_status,
                    "createdAt": shop.created_at.isoformat().replace("+00:00", "Z"),
                }
            }
        )


class AdminShopDocumentsView(APIView):
    permission_classes = [IsAuthenticated, IsAdmin]

    def get(self, request, shop_id):
        documents = ShopDocument.objects.filter(shop_id=shop_id).order_by("-created_at")
        return Response({"documents": [document_full(doc) for doc in documents]})


class AdminPendingShopsView(APIView):
    """Boutiques en attente de validation, pour la file admin de MS4.

    Le consumer RabbitMQ de MS4 (`shop.created` / `merchant.submitted`) est la
    voie normale. S'il était arrêté au moment de la soumission, l'admin ne
    voyait jamais le dossier : MS4 interroge cet endpoint idempotent pour
    reconstruire sa file (`VerificationRequest`). Réservé aux ADMIN.
    """

    permission_classes = [IsAuthenticated, IsAdmin]

    def get(self, request):
        shops = Shop.objects.filter(
            verification_status=ShopStatus.PENDING
        ).order_by("created_at")
        payload = []
        for shop in shops:
            documents = list(
                ShopDocument.objects.filter(shop_id=shop.id).order_by("created_at")
            )
            payload.append(
                shop_dict(
                    shop,
                    documents=[
                        {
                            "id": str(doc.id),
                            "type": doc.type,
                            "fileUrl": f"/api/shops/{shop.id}/documents/{doc.id}",
                            "originalName": doc.original_name,
                            "size": doc.size,
                        }
                        for doc in documents
                    ],
                )
            )
        return Response({"shops": payload})


class AdminDocumentDownloadView(APIView):
    permission_classes = [IsAuthenticated, IsAdmin]

    def get(self, request, shop_id, filename: str):
        if not _URL_RE.match(str(shop_id)):
            raise BadRequestError("Identifiant boutique invalide.")
        if (
            not filename
            or ".." in filename
            or "/" in filename
            or "\\" in filename
            or re.search(r"%2e|%2f|%5c", filename, re.IGNORECASE)
            or not re.fullmatch(r"[a-zA-Z0-9_.-]+", filename)
        ):
            raise BadRequestError("Nom de document invalide.")

        doc = None
        try:
            doc_uuid = str(uuid.UUID(filename))
        except ValueError:
            doc_uuid = None
        if doc_uuid is not None:
            doc = ShopDocument.objects.filter(shop_id=shop_id, id=doc_uuid).first()
        if doc is None:
            doc = ShopDocument.objects.filter(shop_id=shop_id, filename=filename).first()
        if doc is None:
            raise NotFoundError("Document non trouvé.")

        if doc.file_data:
            response = HttpResponse(
                bytes(doc.file_data), content_type=doc.mime_type or "application/pdf"
            )
        else:
            upload_dir = Path(settings.UPLOAD_DIR).resolve()
            safe_name = Path(doc.filename).name
            target = (upload_dir / safe_name).resolve()
            if target.parent != upload_dir or not target.exists():
                raise NotFoundError("Fichier introuvable sur le volume de stockage.")
            response = HttpResponse(target.read_bytes(), content_type=doc.mime_type)

        safe_name = re.sub(
            r"[^A-Za-z0-9._ -]", "_", (doc.original_name or doc.filename or "document")
        )[:120]
        response["Content-Disposition"] = f'inline; filename="{safe_name}"'
        return response


class AdminShopStatusView(APIView):
    permission_classes = [IsAuthenticated, IsAdmin]

    def patch(self, request, shop_id):
        status = request.data.get("status")
        if status not in {
            ShopStatus.PENDING,
            ShopStatus.APPROVED,
            ShopStatus.REJECTED,
            ShopStatus.SUSPENDED,
        }:
            raise BadRequestError(
                "Statut invalide. Valeurs autorisées : PENDING, APPROVED, REJECTED, SUSPENDED"
            )
        reason = request.data.get("reason")

        shop = Shop.objects.select_related("user").filter(id=shop_id).first()
        if shop is None:
            raise NotFoundError("Boutique non trouvée.")
        previous_user_status = shop.user.status
        previous_shop_status = shop.verification_status

        with transaction.atomic():
            Shop.objects.filter(id=shop.id).update(
                verification_status=status,
                reject_reason=(
                    (reason or "Dossier rejeté par l'administrateur")
                    if status == ShopStatus.REJECTED
                    else None
                ),
                suspension_reason=(
                    (reason or "Suspendu par l'administrateur")
                    if status == ShopStatus.SUSPENDED
                    else None
                ),
            )
            if status == ShopStatus.SUSPENDED:
                User.objects.filter(id=shop.user_id).update(status="SUSPENDED")
            elif shop.user.status == "SUSPENDED" and status in {
                ShopStatus.APPROVED,
                ShopStatus.PENDING,
            }:
                User.objects.filter(id=shop.user_id).update(status="ACTIVE")

        shop.refresh_from_db()
        user = User.objects.filter(id=shop.user_id).first()

        _publish(
            "shop.status_changed",
            {
                "shopId": str(shop.id),
                "merchantId": str(shop.user_id),
                "userId": str(shop.user_id),
                "status": _mapped_status(shop),
                "shopStatus": shop.verification_status,
                "reason": shop.suspension_reason or shop.reject_reason or None,
            },
        )
        # E-mail d'information au commerçant quand SON dossier change de
        # statut via cette vue admin (approuvé / refusé / suspendu). Le
        # parcours admin MS4 publie merchant.approved/rejected/suspended,
        # que MS5 transforme déjà en e-mail ; ici on couvre la décision
        # prise directement dans MS1, sans republier ces événements
        # (MS1 les consomme, il ne les émet pas : pas de doublon MS5).
        merchant_email_templates = {
            ShopStatus.APPROVED: "merchant-approved",
            ShopStatus.REJECTED: "merchant-rejected",
            ShopStatus.SUSPENDED: "merchant-suspended",
        }
        silent = bool(request.data.get("silent"))
        email_template = merchant_email_templates.get(status)
        recipient = (user.email or user.pending_email) if user is not None else None
        if not silent and email_template and status != previous_shop_status and recipient:
            reason = shop.suspension_reason or shop.reject_reason or None
            email_data: dict[str, object] = {"shopName": shop.name}
            if reason:
                email_data["reason"] = reason
            _publish(
                "email.send",
                {
                    "eventId": (
                        f"evt-merchant-{status.lower()}-{shop.id}-"
                        f"{int(shop.updated_at.timestamp() * 1000)}"
                    ),
                    "to": recipient,
                    "template": email_template,
                    "locale": "fr",
                    "data": email_data,
                },
            )
        # Les événements de modération (merchant.approved / suspended / reactivated)
        # appartiennent à MS4 (Trust & Moderation). MS1 ne fait que les consommer
        # pour rester aligné ; il ne les republie plus (évite les doublons MS5).
        if user is not None and user.status != previous_user_status:
            _publish(
                "account.status.changed",
                {
                    "userId": str(shop.user_id),
                    "status": user.status,
                    "reason": shop.suspension_reason or shop.reject_reason or None,
                    "changedAt": shop.updated_at.isoformat().replace("+00:00", "Z"),
                },
            )

        payload = shop_dict(shop)
        if user is not None:
            payload["user"] = {
                "id": str(user.id),
                "phoneE164": user.phone_e164,
                "email": user.email,
                "fullName": user.full_name,
                "status": user.status,
                "roles": list(user.roles or []),
            }
        return Response({"shop": payload})


class GeocodeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        query = request.query_params.get("q")
        try:
            return Response(geocoder.geocode(query or "", request.user.id))
        except GeocoderError as exc:
            return Response({"message": exc.message, "code": exc.code}, status=exc.status)


class ReverseGeocodeView(APIView):
    """GET /api/shops/geocode/reverse?lat=..&lng=..

    Adresse affichable du point cliqué sur la carte par le commerçant
    (positionnement direct du repère de la boutique).
    """

    permission_classes = [IsAuthenticated]

    def get(self, request):
        raw_lat = request.query_params.get("lat")
        raw_lng = request.query_params.get("lng")
        try:
            lat = float(raw_lat) if raw_lat is not None else None
            lng = float(raw_lng) if raw_lng is not None else None
        except (TypeError, ValueError):
            lat = lng = None
        if lat is None or lng is None or not (-90 <= lat <= 90) or not (-180 <= lng <= 180):
            return Response(
                {"message": "Paramètres lat/lng invalides.", "code": "BAD_REQUEST"},
                status=400,
            )
        try:
            return Response(geocoder.reverse(lat, lng, request.user.id))
        except GeocoderError as exc:
            return Response({"message": exc.message, "code": exc.code}, status=exc.status)
