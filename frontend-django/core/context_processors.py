"""Template context processor exposing FORSA session state globally."""

from __future__ import annotations

from django.conf import settings
from django.http import HttpRequest

from .api_client import SESSION_ACCESS_TOKEN, get_session_user


def forsa_context(request: HttpRequest) -> dict:
    user = get_session_user(request)
    role = str(user.get('role') or '').upper() if user else ''
    path = request.path or '/'

    if path.startswith('/admin'):
        active_area = 'admin'
    elif path.startswith('/merchant'):
        active_area = 'merchant'
    else:
        active_area = 'client'

    return {
        'current_user': user,
        'current_role': role,
        'is_authenticated': bool(user and request.session.get(SESSION_ACCESS_TOKEN)),
        'forsa_media_base_url': settings.FORSA_MEDIA_BASE_URL,
        'active_area': active_area,
    }
