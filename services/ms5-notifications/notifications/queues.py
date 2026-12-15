"""Files durables et routing keys RabbitMQ pour MS5."""
from __future__ import annotations

QUEUE_USER_REGISTERED = "q.ms5-notifications.user.registered"
QUEUE_SHOP_CREATED = "q.ms5-notifications.shop.created"
QUEUE_RESERVATIONS = "q.ms5-notifications.reservations"
QUEUE_MERCHANTS = "q.ms5-notifications.merchants"
QUEUE_USERS = "q.ms5-notifications.users"
QUEUE_OFFERS = "q.ms5-notifications.offers"
QUEUE_REVIEWS = "q.ms5-notifications.reviews"

RESERVATION_EVENTS = [
    "reservation.created",
    "reservation.accepted",
    "reservation.refused",
    "reservation.cancelled",
    "reservation.picked_up",
    "reservation.expired",
]

MERCHANT_EVENTS = [
    "merchant.approved",
    "merchant.rejected",
    "merchant.suspended",
    "merchant.reactivated",
]

USER_EVENTS = ["user.suspended", "user.reactivated"]

OFFER_EVENTS = [
    "offer.date_verified",
    "offer.date_verified.rejected",
    "offer.manual_review",
]

REVIEW_EVENTS = ["review.created"]
