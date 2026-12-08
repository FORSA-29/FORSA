"""Vues d'authentification — contrats JSON strictement compatibles avec la SPA."""
from __future__ import annotations

import logging
import re
import secrets
import time
import uuid
from datetime import timedelta

import requests as http
from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Role, SocialAccount, User, UserPreferences, log_audit
from accounts.serializers import auth_user_dict
from authentication.models import AuthChallenge, ChallengePurpose
from authentication.services_challenge import (
    create_auth_challenge,
    get_challenge_status,
    verify_auth_challenge,
)
from authentication.services_email import (
    initiate_email_verification,
    resend_verification,
    verify_email,
)
from authentication.services_recovery import (
    check_and_apply_pending_phone,
    complete_phone_recovery,
    start_rebind_phone,
    start_recovery,
    verify_recovery,
)
from authentication.services_session import (
    client_ip,
    create_session,
    list_user_sessions,
    revoke_refresh_token,
    revoke_session_by_id,
    rotate_refresh_token,
)
from ops.auth import IsAuthenticated
from ops.errors import (
    ApiError,
    BadRequestError,
    BrokerUnavailableError,
    ConflictError,
    ForbiddenError,
    NotFoundError,
    RateLimitError,
    UnauthorizedError,
)
from ops.events import BrokerUnavailable, bus
from ops.hashing import hash_string
from ops.jwt_keys import build_token_payload, generate_access_token
from ops.phone import is_valid_algerian_e164, normalize_to_e164

logger = logging.getLogger(__name__)
_UUID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
_CODE_RE = re.compile(r"^\d{6}$")

_ip_windows: dict[str, tuple[int, float]] = {}
_verify_windows: dict[str, tuple[int, float]] = {}


def _memory_limit(
    store: dict[str, tuple[int, float]],
    key: str,
    max_hits: int,
    window_seconds: int,
    message: str,
) -> None:
    now = time.time()
    hits, reset_at = store.get(key, (0, now))
    if reset_at <= now:
        hits, reset_at = 0, now + window_seconds
    hits += 1
    store[key] = (hits, reset_at)
    if hits > max_hits:
        retry_after = max(1, int(reset_at - now))
        raise RateLimitError(message, headers={"Retry-After": str(retry_after)})


def _require_email(value: str) -> str:
    try:
        validate_email(value)
    except ValidationError as exc:
        raise BadRequestError("Format email invalide") from exc
    return value


def _require_code(value) -> str:
    if not isinstance(value, str) or not _CODE_RE.match(value):
        raise BadRequestError("Le code doit contenir exactement 6 chiffres")
    return value


def _require_uuid(value, label: str = "ID de défi invalide") -> str:
    if not isinstance(value, str) or not _UUID_RE.match(value):
        raise BadRequestError(label)
    try:
        return str(uuid.UUID(value))
    except ValueError as exc:
        raise BadRequestError(label) from exc


def _publish_user_registered(*, user_id, email: str | None, role: str, full_name: str | None) -> None:
    normalized_role = "MERCHANT" if role == "MERCHANT" else "CUSTOMER"
    try:
        bus.publish(
            "user.registered",
            {
                "userId": str(user_id),
                "email": email,
                "role": normalized_role,
                "fullName": full_name,
            },
        )
    except Exception as exc:  # noqa: BLE001
        logger.warning("[EventBus] Erreur publish user.registered: %s", exc)


class LoginView(APIView):
    """POST /auth/login — connexion par e-mail et mot de passe."""

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        email_raw = request.data.get("email")
        password = request.data.get("password")
        if not isinstance(email_raw, str) or not email_raw.strip():
            raise BadRequestError("Format email invalide")
        email = _require_email(email_raw.lower().strip())
        if not isinstance(password, str) or not password:
            raise BadRequestError("Le mot de passe est requis")

        user = User.objects.select_related("shop", "preferences").filter(email__iexact=email).first()
        if user is None:
            raise UnauthorizedError("Adresse e-mail ou mot de passe incorrect.")
        if user.status in {"SUSPENDED", "DELETED"}:
            raise ForbiddenError("Ce compte a été suspendu ou supprimé.")
        if not user.has_usable_password():
            raise UnauthorizedError(
                "Aucun mot de passe configuré pour ce compte. "
                "Veuillez vous connecter via Telegram ou définir votre mot de passe."
            )
        if not user.check_password(password):
            raise UnauthorizedError("Adresse e-mail ou mot de passe incorrect.")

        session = create_session(user, request)
        log_audit(
            user_id=str(user.id),
            action="AUTH_LOGIN",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
            metadata={"email": email, "method": "password"},
        )
        return Response(
            {
                "user": auth_user_dict(user),
                "accessToken": session["accessToken"],
                "refreshToken": session["refreshToken"],
                "expiresIn": session["expiresIn"],
            }
        )


class RegisterView(APIView):
    """POST /auth/register — inscription par e-mail et mot de passe."""

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        email_raw = request.data.get("email")
        password = request.data.get("password")
        full_name = request.data.get("fullName")
        role = request.data.get("role")

        if not isinstance(email_raw, str) or not email_raw.strip():
            raise BadRequestError("Format email invalide")
        email = _require_email(email_raw.lower().strip())
        if not isinstance(password, str) or len(password) < 6:
            raise BadRequestError("Le mot de passe doit contenir au moins 6 caractères")
        if not isinstance(full_name, str) or len(full_name.strip()) < 2:
            raise BadRequestError("Le nom complet est requis")
        if role is not None and role not in {"CUSTOMER", "MERCHANT"}:
            raise BadRequestError("Le rôle doit être CUSTOMER ou MERCHANT.")

        existing = User.objects.select_related("shop", "preferences").filter(email__iexact=email).first()
        if existing is not None:
            if existing.has_usable_password():
                raise ConflictError("Un compte existe déjà avec cette adresse e-mail.")
            existing.set_password(password)
            if full_name.strip():
                existing.full_name = full_name.strip()
            existing.save(update_fields=["password", "full_name"])
            existing = User.objects.select_related("shop", "preferences").get(id=existing.id)
            session = create_session(existing, request)
            return Response(
                {
                    "user": auth_user_dict(existing),
                    "accessToken": session["accessToken"],
                    "refreshToken": session["refreshToken"],
                    "expiresIn": session["expiresIn"],
                }
            )

        requested_role = Role.MERCHANT if role == "MERCHANT" else Role.CUSTOMER
        initial_roles = (
            [Role.CUSTOMER, Role.MERCHANT] if requested_role == Role.MERCHANT else [Role.CUSTOMER]
        )
        initial_mode = "merchant" if requested_role == Role.MERCHANT else "customer"

        with transaction.atomic():
            user = User.objects.create_user(
                email=email,
                password=password,
                full_name=full_name.strip(),
                roles=initial_roles,
                active_mode=initial_mode,
                status="ACTIVE",
            )
            UserPreferences.objects.create(
                user=user,
                search_radius_km=10,
                push_enabled=True,
                telegram_notifications=False,
            )

        user = User.objects.select_related("shop", "preferences").get(id=user.id)
        session = create_session(user, request)
        log_audit(
            user_id=str(user.id),
            action="AUTH_REGISTER",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
            metadata={"email": email, "method": "password"},
        )
        _publish_user_registered(
            user_id=user.id,
            email=user.email,
            role=requested_role,
            full_name=user.full_name,
        )
        return Response(
            {
                "user": auth_user_dict(user),
                "accessToken": session["accessToken"],
                "refreshToken": session["refreshToken"],
                "expiresIn": session["expiresIn"],
            },
            status=201,
        )


class TelegramStartView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        phone_raw = request.data.get("phone")
        if not isinstance(phone_raw, str) or not phone_raw.strip():
            raise BadRequestError("Le numéro de téléphone est requis")

        phone = normalize_to_e164(phone_raw)
        if not phone or not is_valid_algerian_e164(phone):
            raise BadRequestError(
                "Numéro de téléphone mobile algérien invalide (+213 5/6/7 xx xx xx)."
            )

        if settings.DEBUG:
            _memory_limit(
                _ip_windows,
                f"start:{client_ip(request) or 'unknown'}",
                10,
                600,
                "Trop de demandes de vérification depuis cette IP (dev).",
            )

        window_start = timezone.now() - timedelta(minutes=10)
        recent = AuthChallenge.objects.filter(phone=phone, created_at__gte=window_start)
        if recent.count() >= settings.RATE_LIMIT_START_MAX:
            oldest = recent.order_by("created_at").first()
            retry_after = 600
            if oldest:
                retry_after = max(
                    1,
                    int((oldest.created_at + timedelta(minutes=10) - timezone.now()).total_seconds()),
                )
            raise RateLimitError(
                "Trop de demandes de vérification pour ce numéro. "
                "Veuillez patienter avant de réessayer.",
                headers={"Retry-After": str(retry_after)},
            )

        if not bus.is_broker_up():
            raise BrokerUnavailableError()

        challenge = create_auth_challenge(phone, ChallengePurpose.LOGIN)

        try:
            bus.publish(
                "telegram.challenge.created",
                {
                    "challengeId": challenge["challengeId"],
                    "nonceHash": challenge["nonceHash"],
                    "phone": phone,
                    "expiresAt": challenge["expiresAt"],
                },
                expiration_ms=600_000,
            )

            user = User.objects.filter(phone_e164=phone).first()
            if user and user.telegram_chat_id:
                code = f"{secrets.randbelow(900000) + 100000:06d}"
                code_expires_at = timezone.now() + timedelta(minutes=5)
                AuthChallenge.objects.filter(id=challenge["challengeId"]).update(
                    code_hash=hash_string(code), expires_at=code_expires_at
                )
                bus.publish(
                    "telegram.send.otp",
                    {
                        "chatId": user.telegram_chat_id,
                        "code": code,
                        "expiresAt": code_expires_at,
                        "challengeId": challenge["challengeId"],
                    },
                )
        except BrokerUnavailable as exc:
            raise BrokerUnavailableError() from exc

        return Response(
            {
                "challengeId": challenge["challengeId"],
                "deepLink": challenge["deepLink"],
                "expiresAt": challenge["expiresAt"],
            }
        )


class TelegramChallengeStatusView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request, challenge_id: str):
        return Response(get_challenge_status(_require_uuid(challenge_id)))


class TelegramVerifyView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        challenge_id = _require_uuid(request.data.get("challengeId"))
        code = _require_code(request.data.get("code"))
        role = request.data.get("role")
        if role is not None and role not in {"CUSTOMER", "MERCHANT"}:
            raise BadRequestError("Le rôle doit être CUSTOMER ou MERCHANT.")
        email = request.data.get("email")
        if email is not None and email != "":
            email = _require_email(str(email))

        if settings.DEBUG:
            _memory_limit(
                _verify_windows,
                f"verify:{client_ip(request) or 'unknown'}",
                10,
                300,
                "Trop de tentatives de vérification. Veuillez patienter avant de réessayer.",
            )

        try:
            verification = verify_auth_challenge(challenge_id, code)
        except Exception as exc:
            log_audit(
                action="AUTH_VERIFY_FAILED",
                ip_address=client_ip(request),
                user_agent=request.META.get("HTTP_USER_AGENT"),
                metadata={"challengeId": challenge_id, "error": str(exc)},
            )
            raise

        challenge = verification["challenge"]
        phone = challenge.phone
        if not phone:
            raise BadRequestError("Numéro de téléphone manquant pour ce défi.")

        if challenge.purpose == ChallengePurpose.RECOVER_PHONE and challenge.user_id:
            result = complete_phone_recovery(
                challenge.user_id,
                phone,
                request.META.get("HTTP_X_TELEGRAM_USER_ID"),
                request.META.get("HTTP_X_TELEGRAM_CHAT_ID"),
            )
            return Response(
                {
                    "success": True,
                    "message": "Numéro de téléphone récupéré avec succès.",
                    "isMerchantDelay": result["isMerchantDelay"],
                    "pendingPhoneActivateAt": result["pendingPhoneActivateAt"],
                }
            )

        normalized_email = email.lower().strip() if email else None
        user = User.objects.select_related("shop", "preferences").filter(phone_e164=phone).first()

        if normalized_email:
            conflict = User.objects.filter(email__iexact=normalized_email)
            if user is not None:
                conflict = conflict.exclude(id=user.id)
            if conflict.exists():
                raise ConflictError(
                    "Cette adresse e-mail est déjà utilisée par un autre compte.",
                    code="EMAIL_ALREADY_USED",
                )

        requested_role = Role.MERCHANT if role == "MERCHANT" else Role.CUSTOMER
        is_new_user = False

        if user is not None:
            check_and_apply_pending_phone(user.id)
            user.refresh_from_db()

            if user.status in {"SUSPENDED", "DELETED"}:
                raise ForbiddenError("Ce compte a été suspendu ou supprimé.")

            target_mode = (
                "merchant"
                if requested_role == Role.MERCHANT and "MERCHANT" in (user.roles or [])
                else "customer"
            )
            updates: dict[str, object] = {}
            if user.status == "DEACTIVATED":
                updates["status"] = "ACTIVE"
            if user.active_mode != target_mode:
                updates["active_mode"] = target_mode
            email_changed = False
            if normalized_email and normalized_email != (user.email or ""):
                updates["email"] = normalized_email
                updates["email_verified_at"] = None
                email_changed = True
            if updates:
                User.objects.filter(id=user.id).update(**updates)
                user.refresh_from_db()
                if email_changed and normalized_email:
                    initiate_email_verification(user.id, normalized_email)
        else:
            is_new_user = True
            initial_roles = (
                [Role.CUSTOMER, Role.MERCHANT]
                if requested_role == Role.MERCHANT
                else [Role.CUSTOMER]
            )
            initial_mode = "merchant" if requested_role == Role.MERCHANT else "customer"
            with transaction.atomic():
                user = User.objects.create_user(
                    phone_e164=phone,
                    email=normalized_email,
                    email_verified_at=None,
                    roles=initial_roles,
                    active_mode=initial_mode,
                    status="ACTIVE",
                )
                UserPreferences.objects.create(
                    user=user,
                    search_radius_km=10,
                    push_enabled=True,
                    telegram_notifications=True,
                )
            if normalized_email:
                initiate_email_verification(user.id, normalized_email)
            _publish_user_registered(
                user_id=user.id,
                email=user.email,
                role=requested_role,
                full_name=user.full_name,
            )

        user = User.objects.select_related("shop", "preferences").get(id=user.id)
        session = create_session(user, request)
        log_audit(
            user_id=str(user.id),
            action="AUTH_REGISTER" if is_new_user else "AUTH_LOGIN",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
            metadata={"phone": phone, "method": "telegram_otp"},
        )

        return Response(
            {
                "user": auth_user_dict(user),
                "accessToken": session["accessToken"],
                "refreshToken": session["refreshToken"],
                "expiresIn": session["expiresIn"],
            }
        )


class RefreshView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        raw = request.data.get("refreshToken")
        if not isinstance(raw, str) or not raw:
            raise BadRequestError("Refresh token manquant ou invalide.")
        return Response(rotate_refresh_token(raw, request))


class LogoutView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        raw = request.data.get("refreshToken")
        if isinstance(raw, str) and raw:
            revoke_refresh_token(raw)
        if request.user and getattr(request.user, "is_authenticated", False):
            log_audit(
                user_id=str(request.user.id),
                action="AUTH_LOGOUT",
                ip_address=client_ip(request),
                user_agent=request.META.get("HTTP_USER_AGENT"),
            )
        return Response({"success": True, "message": "Déconnexion réussie."})


class SessionsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({"sessions": list_user_sessions(request.user.id)})


class RevokeSessionView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, session_id: str):
        if not revoke_session_by_id(request.user.id, session_id):
            raise NotFoundError("Session introuvable ou déjà révoquée.")
        log_audit(
            user_id=str(request.user.id),
            action="SESSION_REVOKED",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
            metadata={"sessionId": session_id},
        )
        return Response({"success": True, "message": "Session révoquée avec succès."})


class SwitchModeView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        raw_mode = request.data.get("mode") or request.data.get("targetRole")
        if not isinstance(raw_mode, str):
            raise BadRequestError('Le mode doit être "customer" ou "merchant"')
        target_mode = raw_mode.strip().lower()
        if target_mode not in {"customer", "merchant"}:
            raise BadRequestError('Le mode doit être "customer" ou "merchant"')

        user = User.objects.select_related("shop").get(id=request.user.id)
        if target_mode == "merchant":
            has_role = "MERCHANT" in (user.roles or [])
            approved = bool(user.shop and user.shop.verification_status == "APPROVED")
            if not has_role or not approved:
                raise ForbiddenError(
                    "Passage en mode commerçant non autorisé : votre compte doit disposer "
                    "du rôle commerçant et d'une boutique approuvée."
                )

        User.objects.filter(id=user.id).update(active_mode=target_mode)
        user.active_mode = target_mode
        shop = getattr(user, "shop", None)
        access_token = generate_access_token(build_token_payload(user, shop))

        log_audit(
            user_id=str(user.id),
            action="SWITCH_MODE",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
            metadata={"newMode": target_mode},
        )
        return Response(
            {
                "success": True,
                "activeMode": target_mode,
                "accessToken": access_token,
                "user": auth_user_dict(user),
            }
        )


class EmailVerifyView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        verify_email(request.user.id, _require_code(request.data.get("code")))
        return Response(
            {
                "success": True,
                "message": "Adresse e-mail vérifiée avec succès.",
                "emailVerified": True,
            }
        )


class EmailVerifyTokenView(APIView):
    """POST /api/auth/verify-email/<token> — alias du lien de confirmation e-mail."""

    permission_classes = [IsAuthenticated]

    def post(self, request, token: str):
        verify_email(request.user.id, _require_code(token))
        return Response(
            {
                "success": True,
                "message": "Adresse e-mail vérifiée avec succès.",
                "emailVerified": True,
            }
        )


class EmailResendView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        resend_verification(request.user.id)
        return Response(
            {"success": True, "message": "Code de vérification renvoyé avec succès."}
        )


class EmailResendPublicView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        email = str(request.data.get("email") or "").strip().lower()
        generic = {
            "success": True,
            "message": "Si un compte non vérifié existe avec cet e-mail, un code a été envoyé.",
        }
        if not email:
            return Response(generic)
        user = User.objects.filter(email__iexact=email, email_verified_at__isnull=True).first()
        if user is not None:
            try:
                resend_verification(user.id)
            except RateLimitError:
                pass
        return Response(generic)


class RecoveryStartView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        email = _require_email(str(request.data.get("email") or ""))
        return Response(start_recovery(email), status=202)


class RecoveryVerifyView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        email = _require_email(str(request.data.get("email") or ""))
        code = _require_code(request.data.get("code"))
        return Response(verify_recovery(email, code))


class RecoveryRebindPhoneView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        token = request.data.get("recoveryToken")
        new_phone = request.data.get("newPhone")
        if not isinstance(token, str) or not token:
            raise BadRequestError("Token de récupération manquant")
        if not isinstance(new_phone, str) or not new_phone:
            raise BadRequestError("Nouveau numéro requis")
        return Response(start_rebind_phone(token, new_phone))


class GoogleAuthView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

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

        google_id = payload.get("sub")
        email = (payload.get("email") or "").lower()
        if not google_id or not email:
            raise UnauthorizedError("Token Google invalide")
        full_name = payload.get("name") or email.split("@")[0]
        avatar_url = payload.get("picture") or None
        role = request.data.get("role")

        account = (
            SocialAccount.objects.select_related("user", "user__shop")
            .filter(provider="GOOGLE", provider_user_id=google_id)
            .first()
        )
        if account:
            user = account.user
            if user.status == "SUSPENDED":
                raise ApiError(
                    "Votre compte est suspendu.", code="ACCOUNT_SUSPENDED", status_code=403
                )
            session = create_session(user, request)
            return Response(
                {
                    **session,
                    "user": {
                        "id": str(user.id),
                        "email": user.email,
                        "fullName": user.full_name,
                        "phone": user.phone_e164,
                        "roles": list(user.roles or []),
                        "role": (user.roles or ["CUSTOMER"])[0],
                        "activeMode": user.active_mode,
                        "avatarUrl": user.avatar_url,
                        "emailVerified": bool(user.email_verified_at),
                        "phoneVerified": True,
                        "needsPhone": not user.phone_e164,
                    },
                }
            )

        existing_user = User.objects.filter(email__iexact=email).first()
        if existing_user:
            return Response(
                {
                    "code": "ACCOUNT_EXISTS",
                    "message": (
                        "Un compte existe déjà avec cette adresse. Connectez-vous avec "
                        "votre mot de passe pour lier Google."
                    ),
                    "email": email,
                },
                status=409,
            )

        if isinstance(role, str) and role in {"CUSTOMER", "MERCHANT"}:
            assigned_role = "MERCHANT" if role == "MERCHANT" else "CUSTOMER"
            with transaction.atomic():
                user = User.objects.create_user(
                    email=email,
                    full_name=full_name,
                    avatar_url=avatar_url,
                    roles=[assigned_role],
                    active_mode=assigned_role.lower(),
                    email_verified_at=timezone.now(),
                    status="ACTIVE",
                )
                UserPreferences.objects.create(user=user)
                SocialAccount.objects.create(
                    provider="GOOGLE", provider_user_id=google_id, user=user
                )
            session = create_session(user, request)
            _publish_user_registered(
                user_id=user.id,
                email=user.email,
                role=assigned_role,
                full_name=user.full_name,
            )
            return Response(
                {
                    **session,
                    "user": {
                        "id": str(user.id),
                        "email": user.email,
                        "fullName": user.full_name,
                        "phone": user.phone_e164,
                        "roles": list(user.roles or []),
                        "activeMode": user.active_mode,
                        "avatarUrl": user.avatar_url,
                    },
                },
                status=201,
            )

        return Response(
            {
                "code": "NEEDS_ROLE",
                "message": "Choisissez votre espace pour créer votre compte.",
                "googleId": google_id,
                "email": email,
                "fullName": full_name,
                "avatarUrl": avatar_url,
            },
            status=202,
        )


class UnsupportedSocialView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        return Response(
            {
                "code": "NOT_IMPLEMENTED",
                "message": "La connexion avec Apple n'est pas encore disponible.",
            },
            status=501,
        )
