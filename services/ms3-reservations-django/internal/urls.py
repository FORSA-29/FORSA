"""Internal (service-to-service) URL patterns — recovery endpoints only."""

from django.urls import re_path

from . import views

urlpatterns = [
    re_path(
        r"^internal/reservations/picked-up/?$",
        views.PickedUpFeedView.as_view(),
        name="internal-reservations-picked-up",
    ),
    re_path(
        r"^internal/reservations/(?P<reservation_id>[^/]+)/republish/?$",
        views.RepublishPickedUpView.as_view(),
        name="internal-reservations-republish",
    ),
]
