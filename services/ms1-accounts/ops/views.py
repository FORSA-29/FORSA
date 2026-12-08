"""Vues techniques : /health, clé publique et JWKS."""
from __future__ import annotations

from datetime import datetime, timezone

from django.conf import settings
from django.db import connection
from django.http import HttpResponse
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from ops import consul
from ops.events import bus
from ops.jwt_keys import get_jwks, get_public_key


class HealthView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request):
        db_status = "up"
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
                cursor.fetchone()
        except Exception:  # noqa: BLE001
            db_status = "down"

        broker_status = bus.get_status()
        payload = {
            "status": "DOWN"
            if db_status == "down"
            else ("DEGRADED" if broker_status == "down" else "UP"),
            "service": "ms1-accounts",
            "instanceId": settings.INSTANCE_ID,
            "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
            "broker": broker_status,
            "db": db_status,
            "registered": consul.is_registered(),
        }
        return Response(payload, status=503 if db_status == "down" else 200)


class PublicKeyView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request):
        return HttpResponse(get_public_key(), content_type="text/plain; charset=utf-8")


class JwksView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request):
        return Response(get_jwks())
