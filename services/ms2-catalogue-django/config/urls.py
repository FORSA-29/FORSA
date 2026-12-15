"""
URL configuration — FORSA MS2.

Phase 3.1 exposes only the health probes. API routers are mounted here in the
next phases, keeping the exact path prefixes of the existing service:

    /health, /health/live, /health/ready
    /api/categories, /api/offers, /api/merchant            (Phase 3.3)
    /internal/offers/{id}/{reserve|release|pickup}         (Phase 3.4)

Note: no trailing slashes, to match Express routing.
"""

from django.urls import include, re_path

from common import views as health_views

# Express (strict routing off) accepts an optional trailing slash, and so do we.
urlpatterns = [
    re_path(r"^health/?$", health_views.health, name="health"),
    re_path(r"^health/live/?$", health_views.health_live, name="health-live"),
    re_path(r"^health/ready/?$", health_views.health_ready, name="health-ready"),

    # Phase 3.3 — categories, offers and merchant dashboard.
    re_path(r"", include("catalogue.urls")),

    # Uploaded images. Express served the UPLOAD_DIR at /media with a
    # cross-origin resource policy; production may put a proxy in front.
    re_path(r"^media/(?P<path>.*)$", health_views.media, name="media"),

    # Phase 3.4 internal stock routes go here, before the catch-all.
    re_path(r"", include("inventory.urls")),

    re_path(r"^.*$", health_views.not_found, name="not-found"),
]

# Rendered when Django runs with DEBUG=False (always true under the test runner).
handler404 = "common.errors.handler404"
handler500 = "common.errors.handler500"
