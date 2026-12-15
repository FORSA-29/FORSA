"""Sonde /health conforme au standard WAMS."""
from __future__ import annotations

from datetime import datetime, timezone

from django.conf import settings
from django.http import JsonResponse
from django.views import View

from ops import consul
from ops.events import bus


class HealthView(View):
    def get(self, request):
        broker_status = bus.get_status()
        return JsonResponse(
            {
                "status": "UP" if broker_status in {"up", "disabled"} else "DEGRADED",
                "service": "ms5-notifications",
                "instanceId": settings.INSTANCE_ID,
                "timestamp": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
                "broker": broker_status,
                "registered": consul.is_registered(),
            },
            status=200,
        )
