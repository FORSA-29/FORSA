"""Routage HTTP de MS1 — contrats identiques à l'implémentation d'origine + Admin Django."""
from django.contrib import admin
from django.urls import include, path

from ops.views import HealthView, IpGeolocationView, JwksView, PublicKeyView
from shops.views import ShopCollectionView

urlpatterns = [
    path("admin/", admin.site.urls),
    path("health", HealthView.as_view(), name="health"),
    path("api/auth/", include("authentication.urls")),
    path("auth/", include("authentication.urls")),
    path("api/users/", include("accounts.urls")),
    path("users/", include("accounts.urls")),
    # Alias sans slash final : le frontend appelle `POST /api/shops`.
    path("api/shops", ShopCollectionView.as_view(), name="shop-create-no-slash"),
    path("shops", ShopCollectionView.as_view(), name="shop-create-no-slash-bare"),
    path("api/shops/", include("shops.urls")),
    path("shops/", include("shops.urls")),
    path("api/auth/jwks", JwksView.as_view(), name="jwks-api"),
    path("api/auth/public-key", PublicKeyView.as_view(), name="public-key-api"),
    path("api/geolocation/ip", IpGeolocationView.as_view(), name="ip-geolocation"),
]
