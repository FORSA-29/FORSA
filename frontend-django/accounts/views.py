"""MS1-backed authentication views for the FORSA MS4 Django frontend."""

from __future__ import annotations

import logging

from django.contrib import messages
from django.shortcuts import redirect, render
from django.urls import reverse
from django.views.decorators.http import require_http_methods, require_POST

from accounts.forms import LoginForm
from accounts.services import (
    login_with_ms1,
    logout_with_ms1,
    revoke_refresh_token,
)
from core.api_client import (
    SESSION_ACCESS_TOKEN,
    ApiClientError,
    clear_session_auth,
    get_session_user,
    set_session_auth,
)
from core.decorators import get_safe_redirect_url

logger = logging.getLogger(__name__)


def _default_redirect_for_role(role: str) -> str:
    """Return the safe MS4 entry destination for a verified MS1 role."""
    normalized = (role or '').strip().upper()
    if normalized in {'ADMIN', 'MERCHANT'}:
        return reverse('trust:index')
    return reverse('trust:home')


def _friendly_auth_error(exc: ApiClientError) -> str:
    """Map an MS1 ApiClientError to a safe user-facing French error."""
    if exc.code == 'SERVICE_UNAVAILABLE':
        return (
            "Le service d'authentification (MS1) est temporairement indisponible. "
            'Veuillez réessayer.'
        )
    if exc.code == 'GATEWAY_TIMEOUT':
        return "Le service d'authentification met trop de temps à répondre. Veuillez réessayer."
    if exc.code == 'BAD_GATEWAY':
        return exc.message or "Réponse inattendue du service d'authentification."
    if exc.status_code == 401:
        return 'Identifiants invalides.'
    if exc.status_code == 403:
        return exc.message or 'Accès refusé pour ce compte.'
    if exc.status_code == 400:
        return 'Veuillez vérifier votre adresse e-mail et votre mot de passe.'
    return 'Connexion impossible pour le moment. Veuillez réessayer.'


def _handle_login(request, *, template_name: str, admin_only: bool):
    raw_next = (
        request.POST.get('next')
        if request.method == 'POST'
        else request.GET.get('next')
    )
    safe_next = get_safe_redirect_url(request, raw_next, default='')

    current_user = get_session_user(request)
    has_token = bool(request.session.get(SESSION_ACCESS_TOKEN))
    if request.method == 'GET' and current_user and has_token:
        current_role = str(current_user.get('role') or '').upper()
        if not admin_only or current_role == 'ADMIN':
            target = safe_next or _default_redirect_for_role(current_role)
            return redirect(target)

    form = LoginForm(request.POST or None)
    if request.method == 'POST' and form.is_valid():
        try:
            result = login_with_ms1(
                form.cleaned_data['email'],
                form.cleaned_data['password'],
            )
        except ApiClientError as exc:
            logger.warning(
                'MS1 login failed (%s, HTTP %s).',
                exc.code,
                exc.status_code,
            )
            form.add_error(None, _friendly_auth_error(exc))
        else:
            role = result.user['role']
            if admin_only and role != 'ADMIN':
                try:
                    revoke_refresh_token(result.refresh_token)
                except ApiClientError as revoke_exc:
                    logger.warning(
                        'Best-effort revocation after non-admin login failed (%s, HTTP %s).',
                        revoke_exc.code,
                        revoke_exc.status_code,
                    )
                form.add_error(
                    None,
                    'Accès réservé aux comptes administrateurs (rôle ADMIN requis).',
                )
            else:
                request.session.cycle_key()
                set_session_auth(
                    request,
                    result.access_token,
                    result.refresh_token,
                    result.user,
                )
                messages.success(request, 'Connexion réussie.')
                target = get_safe_redirect_url(
                    request,
                    raw_next,
                    default=_default_redirect_for_role(role),
                )
                return redirect(target)

    return render(
        request,
        template_name,
        {
            'form': form,
            'next': safe_next,
        },
    )


@require_http_methods(['GET', 'POST'])
def login_view(request):
    """Standard FORSA login page accepting CUSTOMER, MERCHANT, and ADMIN via MS1."""
    return _handle_login(
        request,
        template_name='accounts/login.html',
        admin_only=False,
    )


@require_http_methods(['GET', 'POST'])
def admin_login_view(request):
    """Dedicated admin login page enforcing verified ADMIN role from MS1."""
    return _handle_login(
        request,
        template_name='accounts/admin_login.html',
        admin_only=True,
    )


@require_POST
def logout_view(request):
    """Revoke refresh token on MS1 and always flush the local server-side session."""
    try:
        logout_with_ms1(request)
    finally:
        clear_session_auth(request)
        request.session.flush()

    messages.info(request, 'Vous êtes déconnecté.')
    return redirect('trust:home')
