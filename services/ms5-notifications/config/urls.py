"""Routage HTTP de MS5 (/health, /api/notifications, /notifications)."""
from django.urls import path, re_path

from notifications.views import (
    NotificationListView,
    NotificationMarkAllReadView,
    NotificationMarkReadView,
)
from ops.views import HealthView

urlpatterns = [
    path("health", HealthView.as_view(), name="health"),
    re_path(r"^api/notifications/?$", NotificationListView.as_view(), name="api-notifications-list"),
    re_path(
        r"^api/notifications/read-all/?$",
        NotificationMarkAllReadView.as_view(),
        name="api-notifications-read-all",
    ),
    re_path(
        r"^api/notifications/(?P<notification_id>[^/]+)/read/?$",
        NotificationMarkReadView.as_view(),
        name="api-notifications-read",
    ),
    re_path(r"^notifications/?$", NotificationListView.as_view(), name="notifications-list"),
    re_path(
        r"^notifications/read-all/?$",
        NotificationMarkAllReadView.as_view(),
        name="notifications-read-all",
    ),
    re_path(
        r"^notifications/(?P<notification_id>[^/]+)/read/?$",
        NotificationMarkReadView.as_view(),
        name="notifications-read",
    ),
]
