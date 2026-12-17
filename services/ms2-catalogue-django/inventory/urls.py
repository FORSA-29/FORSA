"""Internal service-to-service URL patterns (Phase 3.4)."""

from django.urls import re_path

from . import views

urlpatterns = [
    re_path(
        r"^internal/offers/pending-verification/?$",
        views.InternalPendingVerificationOffersView.as_view(),
        name="internal-offer-pending-verification",
    ),
    re_path(
        r"^internal/offers/(?P<offer_id>[^/]+)/verification-decision/?$",
        views.InternalOfferVerificationDecisionView.as_view(),
        name="internal-offer-verification-decision",
    ),
    re_path(
        r"^internal/shops/(?P<shop_id>[^/]+)/status/?$",
        views.InternalShopStatusView.as_view(),
        name="internal-shop-status",
    ),
    re_path(
        r"^internal/offers/(?P<offer_id>[^/]+)/reserve/?$",
        views.InternalReserveView.as_view(),
        name="internal-offer-reserve",
    ),
    re_path(
        r"^internal/offers/(?P<offer_id>[^/]+)/release/?$",
        views.InternalReleaseView.as_view(),
        name="internal-offer-release",
    ),
    re_path(
        r"^internal/offers/(?P<offer_id>[^/]+)/pickup/?$",
        views.InternalPickupView.as_view(),
        name="internal-offer-pickup",
    ),
    # Declared last: the pattern above only matches the three action suffixes,
    # so this detail route cannot shadow them.
    re_path(
        r"^internal/offers/(?P<offer_id>[^/]+)/?$",
        views.InternalOfferDetailView.as_view(),
        name="internal-offer-detail",
    ),
]
