"""Root URL configuration for the FORSA MS4 Trust & Moderation Django frontend."""

from django.urls import include, path

urlpatterns = [
    path('', include('core.urls')),
    path('', include('accounts.urls')),
    path('', include('trust.urls')),
]
