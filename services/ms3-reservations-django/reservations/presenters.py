"""Response presenters (JSON contract identical to the Node service).

Plain functions on purpose: exact camelCase keys, JavaScript-style numbers
and ``...Z`` ISO timestamps, like MS2's presenters.
"""

from __future__ import annotations

from common.values import iso_z, js_number

from .models import CartItem, Reservation


def status_history_to_dict(row) -> dict:
    return {
        "id": row.id,
        "reservationId": row.reservation_id,
        "fromStatus": row.from_status,
        "toStatus": row.to_status,
        "reason": row.reason,
        "actorId": row.actor_id,
        "actorRole": row.actor_role,
        "createdAt": iso_z(row.created_at),
    }


def reservation_to_dict(reservation: Reservation, *, include_history: bool = False) -> dict:
    data = {
        "id": reservation.id,
        "customerId": reservation.customer_id,
        "customerEmail": reservation.customer_email,
        "customerName": reservation.customer_name,
        "shopId": reservation.shop_id,
        "offerId": reservation.offer_id,
        "quantity": reservation.quantity,
        # Prisma serialises Decimal(10,2) as a string ("1000"); keep that shape
        # for the frontend (types.ts declares totalPrice: string).
        "totalPrice": format(reservation.total_price, "f") if reservation.total_price is not None else None,
        "status": reservation.status,
        "pickupCode": reservation.pickup_code,
        "qrCodeData": reservation.qr_code_data,
        "pickupStart": iso_z(reservation.pickup_start),
        "pickupEnd": iso_z(reservation.pickup_end),
        "acceptedAt": iso_z(reservation.accepted_at),
        "refusedAt": iso_z(reservation.refused_at),
        "cancelledAt": iso_z(reservation.cancelled_at),
        "pickedUpAt": iso_z(reservation.picked_up_at),
        "expiredAt": iso_z(reservation.expired_at),
        "refusalReason": reservation.refusal_reason,
        "cancelReason": reservation.cancel_reason,
        "expiryReason": reservation.expiry_reason,
        "createdAt": iso_z(reservation.created_at),
        "updatedAt": iso_z(reservation.updated_at),
    }
    if include_history:
        history = reservation.status_history.all().order_by("created_at")
        data["statusHistory"] = [status_history_to_dict(row) for row in history]
    return data


def cart_item_to_dict(row: CartItem) -> dict:
    return {
        "offerId": row.offer_id,
        "shopId": row.shop_id,
        "offerTitle": row.offer_title,
        "shopName": row.shop_name,
        "shopAddress": row.shop_address,
        "photoUrl": row.photo_url,
        "unitPrice": float(row.unit_price) if row.unit_price is not None else 0,
        "quantityAvailable": row.quantity_available,
        "quantity": row.quantity,
    }
