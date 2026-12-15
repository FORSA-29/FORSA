"""
URL configuration — FORSA MS3 "Reservations" (Django).

    /health, /health/live, /health/ready                 (probes)
    /api/reservations[... ]                               (public business API)
    /internal/reservations/picked-up, /:id/republish     (recovery, never via Traefik)

No trailing slashes required, matching the Node/Express contract.
"""

from django.urls import include, re_path

from common import views as health_views

urlpatterns = [
    re_path(r"^health/?$", health_views.health, name="health"),
    re_path(r"^health/live/?$", health_views.health_live, name="health-live"),
    re_path(r"^health/ready/?$", health_views.health_ready, name="health-ready"),

    re_path(r"", include("reservations.urls")),
    re_path(r"", include("internal.urls")),

    re_path(r"^.*$", health_views.not_found, name="not-found"),
]

handler404 = "common.errors.handler404"
handler500 = "common.errors.handler500"
