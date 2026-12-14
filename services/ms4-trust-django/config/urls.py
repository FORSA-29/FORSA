"""
URL configuration — FORSA MS4 "Trust & Moderation" (Django).

    /health, /health/live, /health/ready                 (probes)
    /api/reviews[...], /api/reports[...], /api/admin[...] (business API)

No trailing slashes required, matching the Node/Express contract.
"""

from django.urls import include, re_path

from common import views as common_views
from trust import health as trust_health

urlpatterns = [
    re_path(r"^health/?$", trust_health.health, name="health"),
    re_path(r"^health/live/?$", trust_health.health_live, name="health-live"),
    re_path(r"^health/ready/?$", trust_health.health_ready, name="health-ready"),

    re_path(r"", include("trust.urls")),

    re_path(r"^.*$", common_views.not_found, name="not-found"),
]

handler404 = "common.errors.handler404"
handler500 = "common.errors.handler500"
