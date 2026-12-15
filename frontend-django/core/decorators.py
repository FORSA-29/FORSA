"""Access-control decorators for FORSA Django views."""

from __future__ import annotations

from functools import wraps
from urllib.parse import urlencode
from django.contrib import messages
from django.shortcuts import redirect
from django.urls import reverse
from django.utils.http import url_has_allowed_host_and_scheme

from .api_client import (
    ApiClientError,
    SESSION_ACCESS_TOKEN,
    SESSION_REFRESH_TOKEN,
    api_request,
    get_session_user,
    refresh_access_token,
    set_session_auth,
)


def get_safe_redirect_url(request, target: str | None, default: str = '/') -> str:
    """Return ``target`` only when it points to the current host safely."""
    candidate = (target or '').strip()
    if not candidate:
        return default
    if url_has_allowed_host_and_scheme(
        url=candidate,
        allowed_hosts={request.get_host()},
        require_https=request.is_secure(),
    ):
        return candidate
    return default


def _has_active_session(request) -> bool:
    if request.session.get(SESSION_ACCESS_TOKEN) and get_session_user(request):
        return True
    if request.session.get(SESSION_REFRESH_TOKEN):
        return bool(refresh_access_token(request))
    return False


def forsa_login_required(view_func=None, *, login_url: str = 'accounts:login'):
    """Ensure the visitor has a valid FORSA session before accessing a view."""

    def decorator(func):
        @wraps(func)
        def _wrapped(request, *args, **kwargs):
            if not _has_active_session(request):
                target = reverse(login_url)
                next_url = request.get_full_path()
                query = urlencode({'next': next_url})
                return redirect(f'{target}?{query}')
            return func(request, *args, **kwargs)

        return _wrapped

    if view_func is not None:
        return decorator(view_func)
    return decorator


def role_required(*allowed_roles: str, login_url: str = 'accounts:login'):
    """Restrict a view to users whose FORSA role matches one of allowed_roles."""
    normalized = {role.upper() for role in allowed_roles}

    def decorator(view_func):
        @wraps(view_func)
        def _wrapped(request, *args, **kwargs):
            if not _has_active_session(request):
                target = reverse(login_url)
                query = urlencode({'next': request.get_full_path()})
                return redirect(f'{target}?{query}')

            user = get_session_user(request) or {}
            role = str(user.get('role') or '').upper()
            if role not in normalized:
                messages.error(
                    request,
                    "Vous n'avez pas les droits nécessaires pour accéder à cette page.",
                )
                if role in {'ADMIN', 'MERCHANT'}:
                    return redirect('trust:index')
                return redirect('trust:home')

            return view_func(request, *args, **kwargs)

        return _wrapped

    return decorator


def approved_merchant_required(view_func):
    """Ensure a MERCHANT user has an APPROVED shop before accessing restricted pages."""

    @wraps(view_func)
    @role_required('MERCHANT')
    def _wrapped(request, *args, **kwargs):
        user = get_session_user(request) or {}
        shop_status = str(user.get('shopStatus') or '').upper()

        if shop_status != 'APPROVED':
            # Refresh profile once from MS1 in case admin recently approved the shop
            try:
                data = api_request('ms1', 'GET', '/api/users/me', request=request)
                fresh_user = data.get('user') if isinstance(data, dict) else None
                if isinstance(fresh_user, dict):
                    set_session_auth(
                        request,
                        request.session.get(SESSION_ACCESS_TOKEN, ''),
                        request.session.get(SESSION_REFRESH_TOKEN, ''),
                        fresh_user,
                    )
                    shop_status = str(
                        fresh_user.get('shopStatus')
                        or (fresh_user.get('shop') or {}).get('status')
                        or ''
                    ).upper()
            except ApiClientError:
                pass

        if shop_status != 'APPROVED':
            messages.warning(
                request,
                'Votre boutique doit être approuvée par un administrateur pour accéder à cette section.',
            )
            return redirect('trust:index')

        return view_func(request, *args, **kwargs)

    return _wrapped
