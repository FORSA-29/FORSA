"""Routes boutiques (préfixes /api/shops et /shops)."""
from django.urls import path

from shops import views

urlpatterns = [
    path("", views.ShopCollectionView.as_view(), name="shop-create"),
    path("me", views.MyShopView.as_view(), name="shop-me"),
    path("my", views.MyShopView.as_view(), name="shop-my"),
    path("me/verification", views.ShopVerificationView.as_view(), name="shop-verification"),
    path("my/verification", views.ShopVerificationView.as_view(), name="shop-verification-alias"),
    path("me/documents", views.MyDocumentsView.as_view(), name="shop-documents"),
    path("my/documents", views.MyDocumentsView.as_view(), name="shop-documents-alias"),
    path("geocode", views.GeocodeView.as_view(), name="shop-geocode"),
    path("geocode/reverse", views.ReverseGeocodeView.as_view(), name="shop-geocode-reverse"),
    path(
        "pending",
        views.AdminPendingShopsView.as_view(),
        name="admin-pending-shops",
    ),
    path(
        "<uuid:shop_id>/documents/<str:filename>",
        views.AdminDocumentDownloadView.as_view(),
        name="admin-document-download",
    ),
    path(
        "<uuid:shop_id>/documents",
        views.AdminShopDocumentsView.as_view(),
        name="admin-documents",
    ),
    path(
        "<uuid:shop_id>/status",
        views.AdminShopStatusView.as_view(),
        name="admin-shop-status",
    ),
    path("<uuid:shop_id>", views.PublicShopView.as_view(), name="shop-public"),
]
