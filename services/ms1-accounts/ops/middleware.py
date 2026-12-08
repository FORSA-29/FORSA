"""Middleware HTTP : identifiant d'instance Traefik / WAMS."""
from __future__ import annotations

from django.conf import settings


class InstanceHeaderMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        response = self.get_response(request)
        response["X-Instance-Id"] = settings.INSTANCE_ID
        return response
