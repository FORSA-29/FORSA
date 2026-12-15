"""API URL patterns.

Paths intentionally have no trailing slash requirement (an optional trailing
slash is accepted), matching Express.  ``/api/offers/mine`` is declared before
``/api/offers/<id>`` so GET /mine is not captured as an offer id.
"""

from django.urls import re_path

from . import views

urlpatterns = [
    re_path(r"^api/categories/?$", views.CategoryListView.as_view(), name="categories"),
    re_path(r"^api/offers/?$", views.OfferListCreateView.as_view(), name="offers"),
    re_path(r"^api/offers/mine/?$", views.MyOffersView.as_view(), name="offers-mine"),
    re_path(
        r"^api/offers/(?P<offer_id>[^/]+)/photos/?$",
        views.OfferPhotosView.as_view(),
        name="offer-photos",
    ),
    re_path(
        r"^api/offers/(?P<offer_id>[^/]+)/date-photo/?$",
        views.DatePhotoView.as_view(),
        name="offer-date-photo",
    ),
    re_path(
        r"^api/offers/(?P<offer_id>[^/]+)/submit/?$",
        views.SubmitOfferView.as_view(),
        name="offer-submit",
    ),
    re_path(
        r"^api/offers/(?P<offer_id>[^/]+)/withdraw/?$",
        views.WithdrawOfferView.as_view(),
        name="offer-withdraw",
    ),
    re_path(
        r"^api/offers/(?P<offer_id>[^/]+)/stock-adjustment/?$",
        views.StockAdjustmentView.as_view(),
        name="offer-stock-adjustment",
    ),
    re_path(
        r"^api/offers/(?P<offer_id>[^/]+)/?$",
        views.OfferDetailView.as_view(),
        name="offer-detail",
    ),
    re_path(
        r"^api/merchant/dashboard/?$",
        views.MerchantDashboardView.as_view(),
        name="merchant-dashboard",
    ),
]
