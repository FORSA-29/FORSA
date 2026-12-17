"""Vues d'authentification — contrats JSON strictement compatibles avec la SPA."""
from __future__ import annotations

import logging
import re
import secrets
import uuid
from datetime import timedelta

import requests as http
from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.core.exceptions import ValidationError
from django.core.validators import validate_email
from django.db import transaction
from django.utils import timezone
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import Role, SocialAccount, User, UserPreferences, log_audit
from accounts.serializers import auth_user_dict
from authentication.cookies import (
    attach_auth_cookies,
    clear_auth_cookies,
    read_refresh_cookie,
)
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
    complete_password_reset,
    complete_phone_recovery,
    start_password_reset,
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
from ops.jwt_keys import build_token_payload, effective_role, generate_access_token
from ops.passwords import validate_password_strength
from ops.phone import is_valid_algerian_e164, normalize_to_e164
from ops import ratelimit

logger = logging.getLogger(__name__)
_UUID_RE = re.compile(r"^[0-9a-fA-F-]{36}$")
_CODE_RE = re.compile(r"^\d{6}$")
# Hachage factice pour égaliser le temps de réponse d'un e-mail inconnu.
_DUMMY_PASSWORD_HASH = make_password("forsa-timing-equalizer")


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
    # AdminLoginView passe ce drapeau à True : même authentification, mais
    # seuls les comptes portant le rôle ADMIN peuvent ouvrir une session.
    admin_only = False

    def post(self, request):
        email_raw = request.data.get("email")
        password = request.data.get("password")
        if not isinstance(email_raw, str) or not email_raw.strip():
            raise BadRequestError("Format email invalide")
        email = _require_email(email_raw.lower().strip())
        if not isinstance(password, str) or not password:
            raise BadRequestError("Le mot de passe est requis")

        # Anti-bourrage d'identifiants : limite par IP et par e-mail, en toutes
        # configurations (plus seulement en DEBUG).
        ratelimit.enforce(
            "login-ip",
            client_ip(request),
            limit=20,
            window_seconds=300,
            message="Trop de tentatives de connexion. Veuillez réessayer dans quelques minutes.",
        )
        ratelimit.enforce(
            "login-email",
            email,
            limit=10,
            window_seconds=300,
            message="Trop de tentatives pour ce compte. Veuillez réessayer plus tard.",
        )

        user = User.objects.select_related("shop", "preferences").filter(email__iexact=email).first()
        if user is None:
            # Égalise le temps de réponse avec le cas « mot de passe incorrect »
            # pour limiter l'énumération des adresses e-mail existantes.
            check_password(password, _DUMMY_PASSWORD_HASH)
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

        if self.admin_only and "ADMIN" not in (user.roles or []):
            # Login admin : identifiants valides mais compte non administrateur.
            # Aucune session n'est créée.
            raise ForbiddenError("Accès réservé aux administrateurs.")

        ratelimit.reset("login-email", email)

        if user.status == "DEACTIVATED":
            user.status = "ACTIVE"
            user.save(update_fields=["status"])

        session = create_session(user, request)
        log_audit(
            user_id=str(user.id),
            action="AUTH_LOGIN",
            ip_address=client_ip(request),
            user_agent=request.META.get("HTTP_USER_AGENT"),
            metadata={
                "email": email,
                "method": "admin_password" if self.admin_only else "password",
            },
        )
        return attach_auth_cookies(
            Response(
                {
                    "user": auth_user_dict(user),
                    "accessToken": session["accessToken"],
                    "refreshToken": session["refreshToken"],
                    "expiresIn": session["expiresIn"],
                }
            ),
            session,
            request,
        )


class AdminLoginView(LoginView):
    """POST /auth/admin/login — connexion réservée aux administrateurs.

    Même e-mail + mot de passe que /auth/login, mais seuls les comptes
    portant le rôle ADMIN obtiennent une session (403 sinon, aucune
    session créée). Le login classique reste ouvert à tous les rôles,
    admin compris.
    """

    admin_only = True


class AdminMeView(APIView):
    """GET/PUT /auth/admin/me — profil administrateur (rôle ADMIN requis).

    Délègue à MeView (profil MS1) : mêmes champs, mêmes règles de
    validation (fullName, préférences top-level, e-mail via la procédure
    sécurisée). Le changement de mot de passe reste sur
    PUT /api/users/me/password.
    """

    permission_classes = [IsAuthenticated]

    def _require_admin(self, request) -> None:
        if "ADMIN" not in (getattr(request.user, "roles", None) or []):
            raise ForbiddenError("Accès réservé aux administrateurs.")

    def get(self, request):
        self._require_admin(request)
        from accounts.views import MeView

        return MeView().get(request)

    def put(self, request):
        self._require_admin(request)
        from accounts.views import MeView

        return MeView().put(request)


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
        validate_password_strength(password)
        if not isinstance(full_name, str) or len(full_name.strip()) < 2:
            raise BadRequestError("Le nom complet est requis")
        if role is not None and role not in {"CUSTOMER", "MERCHANT"}:
            raise BadRequestError("Le rôle doit être CUSTOMER ou MERCHANT.")

        ratelimit.enforce(
            "register-ip",
            client_ip(request),
            limit=10,
            window_seconds=3600,
            message="Trop de créations de compte depuis cette adresse. Veuillez réessayer plus tard.",
        )

        existing = User.objects.select_related("shop", "preferences").filter(email__iexact=email).first()
        if existing is not None:
            # Ne jamais convertir un compte existant sans preuve de possession :
            # un compte créé via Telegram/Google n'a pas de mot de passe utilisable
            # et une simple inscription avec le même e-mail permettrait de le
            # détourner (prise de contrôle de compte).
            raise ConflictError(
                "Un compte existe déjà avec cette adresse e-mail. Connectez-vous "
                "avec votre mot de passe, via Telegram, ou utilisez la récupération "
                "de compte."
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
        return attach_auth_cookies(
            Response(
                {
                    "user": auth_user_dict(user),
                    "accessToken": session["accessToken"],
                    "refreshToken": session["refreshToken"],
                    "expiresIn": session["expiresIn"],
                },
                status=201,
            ),
            session,
            request,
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

        is_registration = bool(request.data.get("isRegistration"))
        raw_email = request.data.get("email")
        normalized_start_email = None
        if isinstance(raw_email, str) and raw_email.strip():
            normalized_start_email = _require_email(raw_email.strip()).lower()

        # Même personne, même compte : un client existant peut déposer un
        # dossier commerçant avec le même e-mail et le même numéro (le rôle
        # MERCHANT sera ajouté au compte lors de la vérification, après
        # preuve Telegram ; le mode commerçant ne s'activera qu'après
        # acceptation du dossier). L'e-mail ou le numéro d'un AUTRE compte
        # restent bloqués.
        phone_user = User.objects.filter(phone_e164=phone).first()
        email_user = (
            User.objects.filter(email__iexact=normalized_start_email).first()
            if normalized_start_email
            else None
        )
        same_account = False
        if phone_user is not None and normalized_start_email:
            same_account = email_user is not None and email_user.id == phone_user.id
            if not same_account and (phone_user.pending_email or "").lower() == normalized_start_email:
                same_account = True

        if email_user is not None and not same_account:
            raise ConflictError(
                "Cette adresse e-mail est déjà utilisée par un autre compte.",
                code="EMAIL_ALREADY_USED",
            )
        if is_registration and phone_user is not None and not same_account:
            raise ConflictError(
                "Un compte existe déjà avec ce numéro de téléphone. Veuillez vous connecter.",
                code="PHONE_ALREADY_EXISTS",
            )

        ratelimit.enforce(
            "telegram-start-ip",
            client_ip(request),
            limit=10,
            window_seconds=600,
            message="Trop de demandes de vérification depuis cette adresse. Veuillez patienter.",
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
        is_registration = bool(request.data.get("isRegistration"))
        raw_full_name = request.data.get("fullName")
        raw_password = request.data.get("password")

        ratelimit.enforce(
            "telegram-verify-ip",
            client_ip(request),
            limit=20,
            window_seconds=300,
            message="Trop de tentatives de vérification. Veuillez patienter avant de réessayer.",
        )

        try:
            verification = verify_auth_challenge(
                challenge_id,
                code,
                allowed_purposes={
                    ChallengePurpose.LOGIN,
                    ChallengePurpose.REGISTER,
                    ChallengePurpose.RECOVER_PHONE,
                },
            )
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
            # Ne jamais lire X-Telegram-User-Id / X-Telegram-Chat-Id depuis des
            # en-têtes HTTP non authentifiés : ces identifiants viennent
            # uniquement du bot Telegram via RabbitMQ.
            result = complete_phone_recovery(challenge.user_id, phone)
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

        # Inscription sur un compte existant : autorisée uniquement si
        # l'e-mail soumis est celui du compte du numéro (même personne qui
        # ajoute le rôle commerçant à son compte client). Tout autre
        # e-mail sur un numéro déjà connu reste un conflit.
        same_account_registration = (
            user is not None
            and bool(normalized_email)
            and (
                (user.email or "").lower() == normalized_email
                or (user.pending_email or "").lower() == normalized_email
            )
        )
        if is_registration and user is not None and not same_account_registration:
            raise ConflictError(
                "Un compte existe déjà avec ce numéro de téléphone. Veuillez vous connecter.",
                code="PHONE_ALREADY_EXISTS",
            )

        requested_role = Role.MERCHANT if role == "MERCHANT" else Role.CUSTOMER
        is_new_user = False

        if user is not None:
            check_and_apply_pending_phone(user.id)
            user.refresh_from_db()

            if user.status in {"SUSPENDED", "DELETED"}:
                raise ForbiddenError("Ce compte a été suspendu ou supprimé.")

            updates: dict[str, object] = {}
            if user.status == "DEACTIVATED":
                updates["status"] = "ACTIVE"
            # Conversion client -> commerçant (inscription commerçant avec
            # le même compte) : ajout du rôle MERCHANT au compte existant.
            # Preuves déjà apportées : OTP Telegram sur le numéro du compte
            # + e-mail du compte. Le passage en mode commerçant reste
            # soumis à la boutique approuvée (SwitchModeView) ; ici le mode
            # bascule comme pour un nouveau commerçant afin de déposer le
            # dossier, puis l'utilisateur peut revenir en mode client.
            roles_after = list(user.roles or [])
            if (
                is_registration
                and requested_role == Role.MERCHANT
                and "MERCHANT" not in roles_after
            ):
                roles_after.append(Role.MERCHANT)
                updates["roles"] = roles_after
            target_mode = (
                "merchant"
                if requested_role == Role.MERCHANT and "MERCHANT" in roles_after
                else "customer"
            )
            if user.active_mode != target_mode:
                updates["active_mode"] = target_mode
            pending_email_to_verify: str | None = None
            if normalized_email and not user.email:
                updates["pending_email"] = normalized_email
                pending_email_to_verify = normalized_email
            if updates:
                User.objects.filter(id=user.id).update(**updates)
                user.refresh_from_db()
            if pending_email_to_verify:
                initiate_email_verification(user.id, pending_email_to_verify)
        else:
            full_name: str | None = None
            if isinstance(raw_full_name, str) and raw_full_name.strip():
                full_name = raw_full_name.strip()
                if len(full_name) < 2:
                    raise BadRequestError("Le nom complet doit contenir au moins 2 caractères.")

            password: str | None = None
            if isinstance(raw_password, str) and raw_password != "":
                password = validate_password_strength(raw_password)

            if is_registration:
                if not normalized_email:
                    raise BadRequestError("Une adresse e-mail valide est requise pour l'inscription.")
                if not full_name:
                    raise BadRequestError("Le nom complet doit contenir au moins 2 caractères.")
                if not password:
                    raise BadRequestError("Un mot de passe est requis pour créer votre compte.")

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
                    email=None,
                    pending_email=normalized_email,
                    password=password,
                    full_name=full_name,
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
                email=normalized_email or user.email,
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

        return attach_auth_cookies(
            Response(
                {
                    "user": auth_user_dict(user),
                    "accessToken": session["accessToken"],
                    "refreshToken": session["refreshToken"],
                    "expiresIn": session["expiresIn"],
                }
            ),
            session,
            request,
        )


class RefreshView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        # Le refresh token vient du cookie HttpOnly (navigation) ou du corps
        # JSON (clients non navigateur / tests).
        raw = request.data.get("refreshToken") if hasattr(request, "data") else None
        if not isinstance(raw, str) or not raw:
            raw = read_refresh_cookie(request)
        if not isinstance(raw, str) or not raw:
            raise BadRequestError("Refresh token manquant ou invalide.")
        session = rotate_refresh_token(raw, request)
        return attach_auth_cookies(Response(session), session, request)


class LogoutView(APIView):
    permission_classes = [AllowAny]

    def post(self, request):
        raw = request.data.get("refreshToken")
        if not isinstance(raw, str) or not raw:
            raw = read_refresh_cookie(request)
        if isinstance(raw, str) and raw:
            revoke_refresh_token(raw)
        if request.user and getattr(request.user, "is_authenticated", False):
            log_audit(
                user_id=str(request.user.id),
                action="AUTH_LOGOUT",
                ip_address=client_ip(request),
                user_agent=request.META.get("HTTP_USER_AGENT"),
            )
        return clear_auth_cookies(
            Response({"success": True, "message": "Déconnexion réussie."})
        )


class SessionsView(APIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        return Response({"sessions": list_user_sessions(request.user.id)})


class RevokeSessionView(APIView):
    permission_classes = [IsAuthenticated]

    def delete(self, request, session_id: str):
        validated_id = _require_uuid(session_id, "Identifiant de session invalide")
        if not revoke_session_by_id(request.user.id, validated_id):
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
        return attach_auth_cookies(
            Response(
                {
                    "success": True,
                    "activeMode": target_mode,
                    "accessToken": access_token,
                    "user": auth_user_dict(user),
                }
            ),
            {"accessToken": access_token, "expiresIn": 15 * 60},
            request,
        )


class EmailVerifyView(APIView):
    permission_classes = [IsAuthenticated]

    def post(self, request):
        ratelimit.enforce(
            "email-verify-user",
            str(request.user.id),
            limit=15,
            window_seconds=900,
            message="Trop de tentatives de vérification. Veuillez patienter avant de réessayer.",
        )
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
        ratelimit.enforce(
            "email-verify-user",
            str(request.user.id),
            limit=15,
            window_seconds=900,
            message="Trop de tentatives de vérification. Veuillez patienter avant de réessayer.",
        )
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
        ratelimit.enforce(
            "email-resend-ip",
            client_ip(request),
            limit=10,
            window_seconds=3600,
            message="Trop de demandes de renvoi. Veuillez réessayer plus tard.",
        )
        # Les comptes fraîchement inscrits ont l'adresse en pending_email
        # (email vide tant que le code n'a pas été saisi) : chercher les deux.
        user = (
            User.objects.filter(email__iexact=email, email_verified_at__isnull=True).first()
            or User.objects.filter(
                pending_email__iexact=email, email_verified_at__isnull=True
            ).first()
        )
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
        ratelimit.enforce(
            "recovery-ip",
            client_ip(request),
            limit=10,
            window_seconds=3600,
            message="Trop de demandes de récupération depuis cette adresse. Veuillez réessayer plus tard.",
        )
        return Response(start_recovery(email), status=202)


class RecoveryVerifyView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        email = _require_email(str(request.data.get("email") or ""))
        code = _require_code(request.data.get("code"))
        ratelimit.enforce(
            "recovery-verify-ip",
            client_ip(request),
            limit=20,
            window_seconds=900,
            message="Trop de tentatives de vérification. Veuillez patienter avant de réessayer.",
        )
        ratelimit.enforce(
            "recovery-verify-email",
            email,
            limit=10,
            window_seconds=900,
            message="Trop de tentatives pour ce compte. Veuillez refaire une demande plus tard.",
        )
        return Response(verify_recovery(email, code))


class RecoveryRebindPhoneView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        ratelimit.enforce(
            "recovery-rebind-ip",
            client_ip(request),
            limit=20,
            window_seconds=900,
            message="Trop de tentatives. Veuillez patienter avant de réessayer.",
        )
        token = request.data.get("recoveryToken")
        new_phone = request.data.get("newPhone")
        if not isinstance(token, str) or not token:
            raise BadRequestError("Token de récupération manquant")
        if not isinstance(new_phone, str) or not new_phone:
            raise BadRequestError("Nouveau numéro requis")
        return Response(start_rebind_phone(token, new_phone))


class PasswordResetStartView(APIView):
    """POST /auth/password-reset/start — envoie un LIEN de réinitialisation.

    Réponse générique (202) que le compte existe ou non, comme la
    récupération par code : aucune énumération d'e-mails possible.
    """

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        email = _require_email(str(request.data.get("email") or ""))
        ratelimit.enforce(
            "password-reset-ip",
            client_ip(request),
            limit=10,
            window_seconds=3600,
            message="Trop de demandes depuis cette adresse. Veuillez réessayer plus tard.",
        )
        return Response(start_password_reset(email), status=202)


class PasswordResetCompleteView(APIView):
    """POST /auth/recover/reset (et /auth/password-reset/complete).

    Corps attendu par la page /reset-password : {token, newPassword}.
    Le token vient du lien reçu par e-mail (?token=...), usage unique.
    """

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def post(self, request):
        ratelimit.enforce(
            "password-reset-complete-ip",
            client_ip(request),
            limit=20,
            window_seconds=900,
            message="Trop de tentatives. Veuillez patienter avant de réessayer.",
        )
        token = request.data.get("token")
        new_password = request.data.get("newPassword")
        if not isinstance(token, str) or not token.strip():
            raise BadRequestError("Lien de réinitialisation invalide ou expiré.")
        if not isinstance(new_password, str) or not new_password:
            raise BadRequestError("Le nouveau mot de passe est requis.")
        return Response(complete_password_reset(token, new_password))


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

        ratelimit.enforce(
            "google-auth-ip",
            client_ip(request),
            limit=30,
            window_seconds=300,
            message="Trop de tentatives de connexion Google. Veuillez patienter.",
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
            raise ApiError(
                "Votre adresse e-mail Google n'est pas encore vérifiée. "
                "Veuillez vérifier votre e-mail avant de vous connecter.",
                code="EMAIL_NOT_VERIFIED",
                status_code=403,
            )

        google_id = payload.get("sub")
        email = (payload.get("email") or "").lower()
        if not google_id or not email:
            raise UnauthorizedError("Token Google invalide")
        account = (
            SocialAccount.objects.select_related("user", "user__shop")
            .filter(provider="GOOGLE", provider_user_id=google_id)
            .first()
        )
        if account:
            user = account.user
        else:
            # Compte FORSA existant non encore lié, mais l'e-mail Google est
            # vérifié par Google (contrôle ci-dessus) : Google a déjà prouvé
            # la possession de cette adresse. On lie automatiquement et on
            # connecte directement, sans re-demander le mot de passe FORSA
            # (qui bloquait les utilisateurs connectés par e-mail).
            # La liaison manuelle par mot de passe reste possible depuis le
            # profil via POST /api/users/me/social/google.
            user = User.objects.filter(email__iexact=email).first()
            if user:
                SocialAccount.objects.create(
                    provider="GOOGLE", provider_user_id=google_id, user=user
                )
                log_audit(
                    user_id=str(user.id),
                    action="AUTH_GOOGLE_AUTO_LINK",
                    ip_address=client_ip(request),
                    user_agent=request.META.get("HTTP_USER_AGENT"),
                    metadata={"email": email, "method": "google"},
                )

        if user:
            if user.status in {"SUSPENDED", "DELETED"}:
                raise ApiError(
                    "Votre compte a été suspendu ou supprimé.",
                    code="ACCOUNT_SUSPENDED",
                    status_code=403,
                )
            session = create_session(user, request)
            user_payload = auth_user_dict(user)
            user_payload.update(
                {
                    "role": effective_role(user, list(user.roles or [])),
                    "phoneVerified": True,
                    "needsPhone": not user.phone_e164,
                }
            )
            return attach_auth_cookies(
                Response({**session, "user": user_payload}), session, request
            )

        # Google est réservé aux comptes FORSA existants (décision équipe,
        # cf. docs/rapports/lot-f1.md §4.1) : on ne crée JAMAIS de compte ici.
        # Un e-mail Google absent de la base -> ACCOUNT_NOT_FOUND (404), que
        # le frontend mappe en « Inscrivez-vous d'abord » + lien d'inscription.
        # L'inscription se fait via les flux classiques (téléphone/Telegram
        # ou e-mail + mot de passe), puis Google peut être lié au compte.
        raise ApiError(
            "Aucun compte associé à cette adresse Google. "
            "Inscrivez-vous d'abord pour accéder à FORSA.",
            code="ACCOUNT_NOT_FOUND",
            status_code=404,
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
