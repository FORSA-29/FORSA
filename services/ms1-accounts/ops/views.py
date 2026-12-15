"""Vues techniques : /health, clé publique et JWKS."""
from __future__ import annotations

from datetime import datetime, timezone

from django.conf import settings
from django.db import connection
from django.http import HttpResponse
from rest_framework.permissions import AllowAny
from rest_framework.renderers import BaseRenderer, BrowsableAPIRenderer, JSONRenderer
from rest_framework.response import Response
from rest_framework.views import APIView

from ops import consul
from ops.events import bus
from ops.ip_geolocation import client_ip_from_request, locate_ip
from ops.jwt_keys import get_jwks, get_public_key


class PlainTextRenderer(BaseRenderer):
    """Rend ``text/plain`` acceptable (PEM) sans casser la négociation DRF."""

    media_type = "text/plain"
    format = "txt"
    charset = "utf-8"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if data is None:
            return ""
        return data if isinstance(data, str) else str(data)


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
    renderer_classes = [JSONRenderer, PlainTextRenderer, BrowsableAPIRenderer]

    def get(self, request):
        """Clé publique RS256.

        Compatibilité inter-services :
        - ``Accept: application/json`` (défaut Axios) → ``{publicKey, algorithm, issuer}``
          (format attendu par MS4 et l'ancien MS1 Node) ;
        - ``Accept: text/plain`` / navigateur / ``?output=pem`` → PEM brut
          (format attendu par MS3 et les scripts).
        """
        fmt = str(request.query_params.get("output") or "").strip().lower()
        accept = str(request.headers.get("Accept") or "").lower()
        wants_json = fmt == "json" or (fmt != "pem" and "application/json" in accept)
        if wants_json:
            return Response(
                {
                    "publicKey": get_public_key(),
                    "algorithm": "RS256",
                    "issuer": settings.JWT_ISSUER,
                }
            )
        return HttpResponse(get_public_key(), content_type="text/plain; charset=utf-8")


class IpGeolocationView(APIView):
    """Position approximative (ville) déduite de l'IP publique du client.

    Repli quand le navigateur refuse la géolocalisation : le frontend
    l'appelle en même origine via /api (proxy Vite/Traefik → MS1) avant de
    tenter les fournisseurs publics directement.
    """

    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request):
        result = locate_ip(client_ip_from_request(request))
        if result is None:
            return Response(
                {
                    "code": "IP_GEOLOCATION_UNAVAILABLE",
                    "message": "Position approximative temporairement indisponible.",
                },
                status=503,
            )
        return Response(result)


class JwksView(APIView):
    authentication_classes: list = []
    permission_classes = [AllowAny]

    def get(self, request):
        return Response(get_jwks())
