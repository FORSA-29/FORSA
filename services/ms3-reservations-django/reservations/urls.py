"""Business API URL patterns (``/api/reservations[...]``).

Order matters: ``/mine``, ``/shop``, ``/shop/history`` and ``/pickup`` are
declared before ``/{id}`` so literals are never captured as reservation ids.
Optional trailing slash, matching Express.
"""

from django.urls import re_path

from . import views

urlpatterns = [
    # GET descriptor + POST create share /api/reservations (dispatched by method).
    re_path(r"^api/reservations/?$", views.ReservationRootView.as_view(), name="reservations-root"),
    re_path(r"^api/reservations/shop/history/?$", views.ShopHistoryView.as_view(), name="reservations-shop-history"),
    re_path(r"^api/reservations/shop/?$", views.ShopReservationsView.as_view(), name="reservations-shop"),
    re_path(r"^api/reservations/mine/?$", views.MyReservationsView.as_view(), name="reservations-mine"),
    re_path(r"^api/reservations/cart/?$", views.MyCartView.as_view(), name="reservations-cart"),
    re_path(r"^api/reservations/pickup/?$", views.PickupByCodeView.as_view(), name="reservations-pickup-code"),
    re_path(r"^api/reservations/(?P<reservation_id>[^/]+)/cancel/?$", views.CancelReservationView.as_view(), name="reservations-cancel"),
    re_path(r"^api/reservations/(?P<reservation_id>[^/]+)/accept/?$", views.AcceptReservationView.as_view(), name="reservations-accept"),
    re_path(r"^api/reservations/(?P<reservation_id>[^/]+)/refuse/?$", views.RefuseReservationView.as_view(), name="reservations-refuse"),
    re_path(r"^api/reservations/(?P<reservation_id>[^/]+)/pickup/?$", views.PickupByIdView.as_view(), name="reservations-pickup-id"),
    re_path(r"^api/reservations/(?P<reservation_id>[^/]+)/?$", views.ReservationDetailView.as_view(), name="reservations-detail"),
]
