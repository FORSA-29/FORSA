"""Vues profil utilisateur, mot de passe, avatars, changement de numéro et comptes sociaux."""
from __future__ import annotations

import logging
import re
import secrets
import uuid
from datetime import timedelta
from pathlib import Path

import requests as http
from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.http import HttpResponse
from django.utils import timezone
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import SocialAccount, User, UserPreferences, UserStatus, log_audit
from accounts.serializers import iso, user_dict
from authentication.cookies import clear_auth_cookies
from authentication.models import AuthChallenge, ChallengePurpose, ChallengeStatus, RefreshToken
from authentication.services_challenge import create_auth_challenge, verify_auth_challenge
from authentication.services_recovery import check_and_apply_pending_phone
from authentication.services_session import client_ip
from authentication.views import SwitchModeView as _SwitchModeView
from ops.auth import IsAuthenticated
from ops.errors import (
    ApiError,
    BadRequestError,
    ConflictError,
    NotFoundError,
    UnauthorizedError,
)
from ops.events import bus
from ops.files import MAX_AVATAR_FILE_SIZE, has_image_signature
from ops.hashing import hash_string
from ops.passwords import validate_password_strength
from ops.phone import is_valid_algerian_e164, normalize_to_e164
from ops import ratelimit

logger = logging.getLogger(__name__)
_FILENAME_RE = re.compile(r"^[a-zA-Z0-9._-]+$")


def _require_email(value: str) -> str:
    try:
        validate_email(value)
    except ValidationError as exc:
        raise BadRequestError("Format email invalide") from exc
    return value


class MeView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        user = request.user
        if getattr(user, "pending_phone", None):
            check_and_apply_pending_phone(user.id)
            user = (
                User.objects.select_related("shop", "preferences")
                .filter(id=user.id)
                .first()
            )
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")
        return Response({"user": user_dict(user)})

    def put(self, request):
        user = (
            User.objects.select_related("shop", "preferences")
            .filter(id=request.user.id)
            .first()
        )
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")

        data = request.data
        full_name = data.get("fullName", None)
        if full_name is not None and (not isinstance(full_name, str) or len(full_name.strip()) < 2):
            raise BadRequestError("Le nom doit comporter au moins 2 caractères")

        email_given = "email" in data
        pending_email_to_verify: str | None = None
        if email_given:
            email_value = data.get("email")
            if email_value in (None, ""):
                if user.email:
                    raise BadRequestError(
                        "La suppression de l'adresse e-mail n'est pas autorisée depuis cette route.",
                        code="USE_EMAIL_CHANGE_ENDPOINT",
                    )
            else:
                formatted_email = _require_email(str(email_value)).lower().strip()
                if (user.email or "").lower() != formatted_email:
                    # Un e-mail déjà défini ne se modifie que via la procédure
                    # sécurisée (mot de passe actuel + code envoyé au nouvel e-mail).
                    if user.email:
                        raise BadRequestError(
                            "Utilisez POST /api/users/me/email/change avec votre mot de passe "
                            "actuel pour modifier votre adresse e-mail.",
                            code="USE_EMAIL_CHANGE_ENDPOINT",
                        )
                    conflict = User.objects.filter(email__iexact=formatted_email).exclude(
                        id=user.id
                    )
                    if conflict.exists():
                        raise ConflictError(
                            "Cette adresse e-mail est déjà utilisée par un autre compte."
                        )
                    # Compte sans e-mail (inscription Telegram/Google) : on stocke
                    # l'adresse en attente et on envoie un code de vérification.
                    pending_email_to_verify = formatted_email

        prefs = getattr(user, "preferences", None)
        prefs_changes: dict[str, object] = {}
        if "preferredLocation" in data:
            location = data.get("preferredLocation")
            if location is not None and not isinstance(location, str):
                raise BadRequestError("preferredLocation doit être une chaîne ou null")
            prefs_changes["preferred_location"] = location
        if "searchRadiusKm" in data:
            raw_radius = data.get("searchRadiusKm")
            try:
                radius = int(raw_radius)
            except (TypeError, ValueError) as exc:
                raise BadRequestError("searchRadiusKm doit être un entier") from exc
            if not 1 <= radius <= 500:
                raise BadRequestError("searchRadiusKm doit être compris entre 1 et 500")
            prefs_changes["search_radius_km"] = radius
        for key, field, low, high in (
            ("preferredLatitude", "preferred_latitude", -90.0, 90.0),
            ("preferredLongitude", "preferred_longitude", -180.0, 180.0),
        ):
            if key in data:
                raw_coord = data.get(key)
                if raw_coord is None:
                    prefs_changes[field] = None
                else:
                    try:
                        coord = float(raw_coord)
                    except (TypeError, ValueError) as exc:
                        raise BadRequestError(f"{key} doit être un nombre") from exc
                    if not low <= coord <= high:
                        raise BadRequestError(f"{key} hors limites")
                    prefs_changes[field] = coord
        for key in ("pushEnabled", "telegramNotifications", "emailNotifications"):
            if key in data:
                value = data.get(key)
                if not isinstance(value, bool):
                    raise BadRequestError(f"{key} doit être un booléen")
                prefs_changes[
                    {
                        "pushEnabled": "push_enabled",
                        "telegramNotifications": "telegram_notifications",
                        "emailNotifications": "email_notifications",
                    }[key]
                ] = value

        with transaction.atomic():
            update_fields: list[str] = []
            if full_name is not None:
                user.full_name = full_name.strip()
                update_fields.append("full_name")
            if pending_email_to_verify:
                user.pending_email = pending_email_to_verify
                update_fields.append("pending_email")
            if update_fields:
                user.save(update_fields=update_fields)

            if prefs_changes:
                if prefs is None:
                    UserPreferences.objects.create(
                        user=user,
                        preferred_location=prefs_changes.get("preferred_location"),
                        preferred_latitude=prefs_changes.get("preferred_latitude"),
                        preferred_longitude=prefs_changes.get("preferred_longitude"),
                        search_radius_km=prefs_changes.get("search_radius_km", 10),
                        push_enabled=prefs_changes.get("push_enabled", True),
                        telegram_notifications=prefs_changes.get("telegram_notifications", True),
                        email_notifications=prefs_changes.get("email_notifications", True),
                    )
                else:
                    for field, value in prefs_changes.items():
                        setattr(prefs, field, value)
                    prefs.save(update_fields=list(prefs_changes))

        if pending_email_to_verify:
            from authentication.services_email import initiate_email_verification

            initiate_email_verification(
                user.id,
                pending_email_to_verify,
                locale=str(data.get("locale") or "fr"),
            )

        refreshed = User.objects.select_related("shop", "preferences").get(id=user.id)
        return Response({"user": user_dict(refreshed)})

    def delete(self, request):
        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")

        data = request.data if isinstance(request.data, dict) else {}
        password = data.get("password") or data.get("currentPassword")

        if user.has_usable_password():
            if not isinstance(password, str) or not password:
                raise BadRequestError(
                    "Veuillez saisir votre mot de passe pour confirmer la suppression."
                )
            if not user.check_password(password):
                raise UnauthorizedError("Mot de passe actuel incorrect.")

        user_id = str(user.id)
        user_email = user.email
        ip = client_ip(request)
        ua = request.META.get("HTTP_USER_AGENT")

        with transaction.atomic():
            AuthChallenge.objects.filter(user=user).delete()
            RefreshToken.objects.filter(user=user).delete()
            user.delete()

        log_audit(
            user_id=None,
            action="USER_DELETED",
            ip_address=ip,
            user_agent=ua,
            metadata={"deletedUserId": user_id, "email": user_email},
        )
        try:
            bus.publish(
                "user.deleted",
                {"userId": user_id, "email": user_email},
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("[EventBus] Erreur publish user.deleted: %s", exc)

        return clear_auth_cookies(
            Response(
                {
                    "success": True,
                    "message": "Compte supprimé définitivement.",
                }
            )
        )


class DeactivateAccountView(APIView):
    """POST /api/users/me/deactivate — désactivation temporaire du compte."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")

        with transaction.atomic():
            user.status = UserStatus.DEACTIVATED
            user.save(update_fields=["status"])
            RefreshToken.objects.filter(user=user, revoked=False).update(revoked=True)

        log_audit(
            user_id=str(user.id),
            action="USER_DEACTIVATED",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
        )
        return clear_auth_cookies(
            Response(
                {
                    "success": True,
                    "message": "Compte désactivé temporairement.",
                }
            )
        )


class PasswordUpdateView(APIView):
    """PUT /api/users/me/password — modification du mot de passe."""

    permission_classes = [IsAuthenticated]

    def put(self, request):
        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")

        current_password = request.data.get("currentPassword")
        new_password = request.data.get("newPassword")
        validate_password_strength(new_password, field="Le nouveau mot de passe")

        # Un access token volé ne doit pas suffire à changer le mot de passe :
        # le mot de passe actuel est obligatoire dès qu'il en existe un.
        if user.has_usable_password():
            if not isinstance(current_password, str) or not current_password:
                raise BadRequestError(
                    "Le mot de passe actuel est requis pour modifier le mot de passe."
                )
            if not user.check_password(current_password):
                raise UnauthorizedError("Mot de passe actuel incorrect.")
            if current_password == new_password:
                raise BadRequestError(
                    "Le nouveau mot de passe doit être différent du mot de passe actuel."
                )

        user.set_password(new_password)
        user.save(update_fields=["password"])
        return Response({"success": True, "message": "Mot de passe mis à jour avec succès."})


class EmailChangeView(APIView):
    """POST /api/users/me/email/change — démarre le changement d'e-mail (code OTP)."""

    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")

        raw_email = request.data.get("email")
        if not isinstance(raw_email, str) or not raw_email.strip():
            raise BadRequestError("Adresse e-mail requise.")

        # Vérification obligatoire du mot de passe actuel si le compte en possède un :
        # sans cela, un access token volé suffirait à détourner le compte via un
        # e-mail contrôlé par l'attaquant.
        current_password = request.data.get("currentPassword")
        if user.has_usable_password():
            if not isinstance(current_password, str) or not current_password:
                raise BadRequestError(
                    "Votre mot de passe actuel est requis pour changer d'adresse e-mail."
                )
            if not user.check_password(current_password):
                raise UnauthorizedError("Mot de passe actuel incorrect.")
        elif user.email:
            raise BadRequestError(
                "Définissez d'abord un mot de passe dans Sécurité avant de modifier votre adresse e-mail.",
                code="PASSWORD_REQUIRED",
            )

        formatted_email = _require_email(raw_email.strip()).lower()
        if (user.email or "").lower() == formatted_email:
            return Response(
                {
                    "success": True,
                    "requiresVerification": False,
                    "message": "Cette adresse e-mail est déjà associée à votre compte.",
                    "user": user_dict(user),
                }
            )

        conflict = User.objects.filter(email__iexact=formatted_email).exclude(id=user.id)
        if conflict.exists():
            raise ConflictError(
                "Cette adresse e-mail est déjà associée à un autre compte.",
                code="EMAIL_ALREADY_EXISTS",
            )

        user.pending_email = formatted_email
        user.save(update_fields=["pending_email"])

        locale = str(request.data.get("locale") or "fr")
        from authentication.services_email import initiate_email_verification

        initiate_email_verification(user.id, formatted_email, locale=locale)

        return Response(
            {
                "success": True,
                "requiresVerification": True,
                "message": "Un code de vérification a été envoyé à la nouvelle adresse e-mail.",
                "pendingEmail": formatted_email,
                "user": user_dict(user),
            }
        )


class PhoneAddStartView(APIView):
    """POST /api/users/me/phone/add — ajout d'un numéro à un compte qui n'en a pas.

    Une personne sans numéro (ex. compte Google) ne peut pas recevoir de code
    sur son « Telegram actuel » : elle écrit directement son numéro, puis le
    vérifie via Telegram (partage du contact correspondant + bot). Le défi
    ``CHANGE_PHONE`` est appliqué par le consommateur Telegram existant
    (``ops.consumers.handle_telegram_contact``), avec ``old_phone = None``.
    Règle produit : 1 personne = 1 numéro, 1 numéro = 1 compte (unicité).
    """

    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")
        if user.phone_e164:
            raise BadRequestError(
                "Un numéro est déjà associé à votre compte. "
                "Utilisez le changement de numéro pour le modifier.",
                code="USE_PHONE_CHANGE_ENDPOINT",
            )

        new_phone_raw = request.data.get("newPhone") or request.data.get("phone")
        if not isinstance(new_phone_raw, str) or len(new_phone_raw.strip()) < 8:
            raise BadRequestError("Le numéro de téléphone est requis")
        normalized_new_phone = normalize_to_e164(new_phone_raw)
        if not normalized_new_phone or not is_valid_algerian_e164(normalized_new_phone):
            raise BadRequestError(
                "Numéro de mobile algérien invalide (+213 5/6/7 xx xx xx)."
            )

        existing = User.objects.filter(phone_e164=normalized_new_phone).first()
        if existing is not None and str(existing.id) != str(user.id):
            raise ConflictError(
                "Ce numéro de téléphone est déjà associé à un autre compte.",
                code="PHONE_ALREADY_EXISTS",
            )

        ratelimit.enforce(
            "phone-add-start",
            str(user.id),
            limit=5,
            window_seconds=900,
            message="Trop de demandes d'ajout de numéro. Veuillez patienter.",
        )

        step = create_auth_challenge(
            normalized_new_phone,
            ChallengePurpose.CHANGE_PHONE,
            user.id,
            normalized_new_phone,
        )

        try:
            bus.publish(
                "telegram.challenge.created",
                {
                    "challengeId": step["challengeId"],
                    "nonceHash": step["nonceHash"],
                    "phone": normalized_new_phone,
                    "expiresAt": step["expiresAt"],
                },
                expiration_ms=600_000,
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("[EventBus] Erreur publish telegram.challenge.created: %s", exc)

        log_audit(
            user_id=str(user.id),
            action="PHONE_ADD_INITIATED",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
        )
        return Response(
            {
                "status": "AWAITING_TELEGRAM_LINK",
                "requiresCurrentConfirmation": False,
                "step2ChallengeId": step["challengeId"],
                "challengeId": step["challengeId"],
                "deepLink": step["deepLink"],
                "expiresAt": step["expiresAt"],
                "message": (
                    "Veuillez ouvrir le lien Telegram avec le compte possédant "
                    "votre numéro pour le confirmer et le lier à votre compte."
                ),
            }
        )


class PhoneChangeStartView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")
        if not user.phone_e164 or not user.telegram_chat_id:
            raise BadRequestError(
                "Aucun compte Telegram n'est lié à votre compte actuel pour recevoir "
                "le code de confirmation."
            )

        ratelimit.enforce(
            "phone-change-start",
            str(user.id),
            limit=5,
            window_seconds=900,
            message="Trop de demandes de changement de numéro. Veuillez patienter.",
        )

        code = f"{secrets.randbelow(900000) + 100000:06d}"
        nonce = secrets.token_hex(16)
        expires_at = timezone.now() + timedelta(minutes=5)
        challenge = AuthChallenge.objects.create(
            phone=user.phone_e164,
            purpose=ChallengePurpose.CONFIRM_SENSITIVE,
            user_id=str(user.id),
            nonce_hash=hash_string(nonce),
            code_hash=hash_string(code),
            expires_at=expires_at,
            status=ChallengeStatus.PENDING,
        )

        try:
            bus.publish(
                "telegram.send.otp",
                {
                    "chatId": user.telegram_chat_id,
                    "code": code,
                    "expiresAt": expires_at,
                    "challengeId": str(challenge.id),
                },
            )
        except Exception:  # noqa: BLE001
            pass

        log_audit(
            user_id=str(user.id),
            action="PHONE_CHANGE_INITIATED",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
        )
        return Response(
            {
                "challengeId": str(challenge.id),
                "expiresAt": iso(expires_at),
                "message": "Un code de confirmation a été envoyé sur votre compte Telegram actuel.",
            }
        )


class PhoneChangeVerifyView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        challenge_raw = request.data.get("challengeId")
        try:
            challenge_id = str(uuid.UUID(str(challenge_raw)))
        except (TypeError, ValueError) as exc:
            raise BadRequestError("Identifiant de défi invalide") from exc

        code = request.data.get("code")
        if not isinstance(code, str) or not re.fullmatch(r"\d{6}", code):
            raise BadRequestError("Le code doit contenir 6 chiffres")

        new_phone_raw = request.data.get("newPhone")
        if not isinstance(new_phone_raw, str) or len(new_phone_raw) < 8:
            raise BadRequestError("Le nouveau numéro de téléphone est requis")

        normalized_new_phone = normalize_to_e164(new_phone_raw)
        if not normalized_new_phone or not is_valid_algerian_e164(normalized_new_phone):
            raise BadRequestError(
                "Nouveau numéro de mobile algérien invalide (+213 5/6/7 xx xx xx)."
            )

        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise NotFoundError("Utilisateur non trouvé.")
        if user.phone_e164 == normalized_new_phone:
            raise BadRequestError(
                "Le nouveau numéro doit être différent de votre numéro actuel."
            )

        existing = User.objects.filter(phone_e164=normalized_new_phone).first()
        if existing is not None and str(existing.id) != str(user.id):
            raise ConflictError("Ce numéro de téléphone est déjà associé à un autre compte.")

        ratelimit.enforce(
            "phone-change-verify",
            str(user.id),
            limit=10,
            window_seconds=900,
            message="Trop de tentatives de vérification. Veuillez patienter avant de réessayer.",
        )
        verify_auth_challenge(
            challenge_id,
            code,
            expected_purpose=ChallengePurpose.CONFIRM_SENSITIVE,
            expected_user_id=str(user.id),
        )

        step2 = create_auth_challenge(
            normalized_new_phone,
            ChallengePurpose.CHANGE_PHONE,
            user.id,
            normalized_new_phone,
        )

        # Publication du défi créé vers MS5 (condensat SHA-256 uniquement)
        try:
            bus.publish(
                "telegram.challenge.created",
                {
                    "challengeId": step2["challengeId"],
                    "nonceHash": step2["nonceHash"],
                    "phone": normalized_new_phone,
                    "expiresAt": step2["expiresAt"],
                },
                expiration_ms=600_000,
            )
        except Exception as exc:  # noqa: BLE001
            logger.warning("[EventBus] Erreur publish telegram.challenge.created: %s", exc)

        return Response(
            {
                "status": "AWAITING_TELEGRAM_LINK",
                "step2ChallengeId": step2["challengeId"],
                "deepLink": step2["deepLink"],
                "expiresAt": iso(step2["expiresAt"]),
                "message": (
                    "Code confirmé. Veuillez ouvrir le lien Telegram avec le compte "
                    "possédant votre nouveau numéro pour finaliser la mise à jour."
                ),
            }
        )


class AvatarUploadView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        uploaded = request.FILES.get("avatar") or request.FILES.get("photo")
        if uploaded is None:
            raise BadRequestError('Aucun fichier reçu. Envoyez un fichier dans le champ "avatar".')
        if uploaded.size > MAX_AVATAR_FILE_SIZE:
            raise ApiError("La photo ne peut pas dépasser 2 Mo.", code="FILE_TOO_LARGE", status_code=400)

        data = uploaded.read()
        if len(data) > MAX_AVATAR_FILE_SIZE:
            raise ApiError("La photo ne peut pas dépasser 2 Mo.", code="FILE_TOO_LARGE", status_code=400)
        mime = uploaded.content_type or ""
        if mime not in {"image/jpeg", "image/png", "image/webp"}:
            raise ApiError("Seuls JPG, PNG et WebP sont acceptés.", code="INVALID_FILE_TYPE", status_code=400)
        if not has_image_signature(data, mime):
            raise ApiError(
                "Le contenu du fichier ne correspond pas à une image valide.",
                code="INVALID_FILE_CONTENT",
                status_code=400,
            )

        ext = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp" }.get(mime, ".jpg")
        avatar_id = secrets.token_hex(16)
        new_url = f"/api/users/avatars/{avatar_id}{ext}"

        User.objects.filter(id=request.user.id).update(
            avatar_id=avatar_id,
            avatar_url=new_url,
            avatar_data=data,
            avatar_mime=mime,
        )
        return Response({"avatarUrl": new_url})

    def delete(self, request):
        User.objects.filter(id=request.user.id).update(
            avatar_id=None,
            avatar_url=None,
            avatar_data=None,
            avatar_mime=None,
        )
        return Response({"message": "Photo de profil supprimée."})


class AvatarServeView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request, filename: str):
        if not filename or Path(filename).name != filename or not _FILENAME_RE.match(filename):
            raise NotFoundError("Avatar non trouvé")

        avatar_id = re.sub(r"\.[^.]+$", "", filename)
        user = User.objects.filter(avatar_id=avatar_id).only("avatar_data", "avatar_mime").first()
        if user is None:
            raise NotFoundError("Avatar non trouvé")

        if user.avatar_data:
            response = HttpResponse(bytes(user.avatar_data), content_type=user.avatar_mime or "image/jpeg")
            response["Cache-Control"] = "public, max-age=604800"
            return response

        legacy = Path(settings.AVATAR_DIR) / Path(filename).name
        if legacy.exists() and legacy.is_file():
            response = HttpResponse(legacy.read_bytes(), content_type=user.avatar_mime or "image/jpeg")
            response["Cache-Control"] = "public, max-age=604800"
            return response

        raise NotFoundError("Avatar non trouvé")


class SocialListView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        accounts = SocialAccount.objects.filter(user_id=request.user.id).order_by("created_at")
        return Response(
            [{"provider": account.provider, "linkedAt": iso(account.created_at)} for account in accounts]
        )


class SocialLinkGoogleView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        if not settings.GOOGLE_CLIENT_ID:
            raise ApiError(
                "La connexion Google n'est pas encore configurée.",
                code="GOOGLE_NOT_CONFIGURED",
                status_code=503,
            )
        id_token = request.data.get("idToken")
        if not isinstance(id_token, str) or not id_token:
            raise ApiError("Le token Google est requis.", code="MISSING_TOKEN", status_code=400)
        try:
            response = http.get(
                "https://oauth2.googleapis.com/tokeninfo",
                params={"id_token": id_token},
                timeout=5,
            )
            payload = response.json()
        except Exception as exc:  # noqa: BLE001
            raise UnauthorizedError("Token Google invalide ou expiré") from exc
        if response.status_code != 200 or payload.get("aud") != settings.GOOGLE_CLIENT_ID:
            raise UnauthorizedError("Token Google invalide ou expiré")
        iss = payload.get("iss")
        if iss and iss not in {"accounts.google.com", "https://accounts.google.com"}:
            raise UnauthorizedError("Token Google invalide ou expiré")
        if str(payload.get("email_verified", "")).lower() not in {"true", "1"}:
            raise UnauthorizedError(
                "L'adresse e-mail Google n'est pas vérifiée. "
                "Veuillez vérifier votre adresse auprès de Google."
            )

        google_id = payload.get("sub")
        if not google_id:
            raise UnauthorizedError("Token Google invalide")
        if SocialAccount.objects.filter(provider="GOOGLE", provider_user_id=google_id).exists():
            raise ApiError(
                "Ce compte Google est déjà lié à un compte FORSA",
                code="ALREADY_LINKED",
                status_code=409,
            )
        SocialAccount.objects.create(
            provider="GOOGLE", provider_user_id=google_id, user_id=request.user.id
        )
        return Response({"message": "Compte Google lié avec succès."})

    def delete(self, request):
        return SocialUnlinkView().delete(request, "GOOGLE")


class SocialUnlinkView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, provider: str):
        provider = (provider or "").upper()
        if provider not in {"GOOGLE", "APPLE"}:
            raise ApiError("Fournisseur invalide", code="INVALID_PROVIDER", status_code=400)

        user = User.objects.filter(id=request.user.id).first()
        if user is None:
            raise UnauthorizedError()
        accounts = list(SocialAccount.objects.filter(user_id=user.id))
        has_social = any(account.provider == provider for account in accounts)
        other_socials = [a for a in accounts if a.provider != provider]
        if has_social and not user.phone_e164 and not other_socials:
            raise ApiError(
                "Vous ne pouvez pas supprimer votre dernier moyen de connexion.",
                code="LAST_LOGIN_METHOD",
                status_code=403,
            )

        SocialAccount.objects.filter(user_id=user.id, provider=provider).delete()
        return Response({"message": f"Compte {provider} délié avec succès."})


class SwitchModeAliasView(_SwitchModeView):
    """Alias /users/me/switch-mode (même comportement que /auth/switch-mode)."""
