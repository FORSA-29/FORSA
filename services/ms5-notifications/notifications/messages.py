"""Titres et corps des notifications IN_APP en français et en arabe."""
from __future__ import annotations


def _shop_suffix_fr(shop_name: str | None) -> str:
    return f" chez {shop_name}" if shop_name else ""


def _shop_suffix_ar(shop_name: str | None) -> str:
    return f" لدى {shop_name}" if shop_name else ""


def render_notification_text(kind: str, data: dict | None, locale: str = "fr") -> tuple[str, str]:
    vars_dict = data or {}
    is_ar = str(locale or "fr").startswith("ar")
    reservation = vars_dict.get("reservationId") or ""
    offer = vars_dict.get("offerId") or ""
    shop_name = vars_dict.get("shopName")
    code = vars_dict.get("code") or ""
    quantity = vars_dict.get("quantity")
    reason = vars_dict.get("reason")
    verified_date = vars_dict.get("verifiedDate")
    full_name = vars_dict.get("fullName")

    if kind == "reservation-created-customer":
        if is_ar:
            return (
                "تم تأكيد الحجز",
                f"حجزك {reservation}{_shop_suffix_ar(shop_name)} مؤكد. رمز الاستلام: {code}.",
            )
        return (
            "Réservation confirmée",
            f"Votre réservation {reservation}{_shop_suffix_fr(shop_name)} est confirmée. Code de retrait : {code}.",
        )

    if kind == "reservation-created-merchant":
        if is_ar:
            qty_txt = f" بكمية {quantity}" if quantity is not None else ""
            return ("حجز جديد", f"تلقيت حجزاً جديداً {reservation} على العرض {offer}{qty_txt}.")
        qty_txt = f" (quantité {quantity})" if quantity is not None else ""
        return (
            "Nouvelle réservation",
            f"Vous avez reçu la réservation {reservation} sur l'offre {offer}{qty_txt}.",
        )

    if kind == "reservation-accepted":
        if is_ar:
            return (
                "تم قبول الحجز",
                f"تم قبول حجزك {reservation}{_shop_suffix_ar(shop_name)} من طرف التاجر.",
            )
        return (
            "Réservation acceptée",
            f"Votre réservation {reservation}{_shop_suffix_fr(shop_name)} a été acceptée par le commerçant.",
        )

    if kind == "reservation-refused":
        if is_ar:
            return (
                "تم رفض الحجز",
                f"تم رفض حجزك {reservation}{_shop_suffix_ar(shop_name)} من طرف التاجر.",
            )
        return (
            "Réservation refusée",
            f"Votre réservation {reservation}{_shop_suffix_fr(shop_name)} a été refusée par le commerçant.",
        )

    if kind == "reservation-cancelled-customer":
        if is_ar:
            return ("تم إلغاء الحجز", f"تم إلغاء حجزك {reservation}{_shop_suffix_ar(shop_name)}.")
        return (
            "Réservation annulée",
            f"Votre réservation {reservation}{_shop_suffix_fr(shop_name)} a été annulée.",
        )

    if kind == "reservation-cancelled-merchant":
        if is_ar:
            return ("ألغى العميل الحجز", f"ألغى العميل الحجز {reservation} على العرض {offer}.")
        return (
            "Réservation annulée par le client",
            f"Le client a annulé la réservation {reservation} sur l'offre {offer}.",
        )

    if kind == "reservation-picked-up":
        if is_ar:
            return ("تم استلام الطلب", f"تم استلام حجزك {reservation} بنجاح.")
        return ("Réservation récupérée", f"Votre réservation {reservation} a bien été récupérée.")

    if kind == "reservation-expired":
        if is_ar:
            return ("انتهت صلاحية الحجز", f"انتهت صلاحية حجزك {reservation} دون استلامه.")
        return (
            "Réservation expirée",
            f"Votre réservation {reservation} a expiré sans être récupérée.",
        )

    if kind == "merchant-approved":
        if is_ar:
            return ("تمت الموافقة على المتجر", f"تمت الموافقة على متجرك{_shop_suffix_ar(shop_name)}.")
        return ("Boutique approuvée", f"Votre boutique{_shop_suffix_fr(shop_name)} a été approuvée.")

    if kind == "merchant-rejected":
        if is_ar:
            suffix = f" السبب: {reason}." if reason else ""
            return ("تم رفض طلب التاجر", f"تم رفض طلب متجرك{_shop_suffix_ar(shop_name)}.{suffix}")
        suffix = f" Motif : {reason}." if reason else ""
        return (
            "Dossier commerçant refusé",
            f"Votre dossier{_shop_suffix_fr(shop_name)} a été refusé.{suffix}",
        )

    if kind == "merchant-suspended":
        if is_ar:
            suffix = f" السبب: {reason}." if reason else ""
            return ("تم تعليق المتجر", f"تم تعليق متجرك{_shop_suffix_ar(shop_name)}.{suffix}")
        suffix = f" Motif : {reason}." if reason else ""
        return ("Boutique suspendue", f"Votre boutique{_shop_suffix_fr(shop_name)} a été suspendue.{suffix}")

    if kind == "merchant-reactivated":
        if is_ar:
            return ("تمت إعادة تفعيل المتجر", f"تمت إعادة تفعيل متجرك{_shop_suffix_ar(shop_name)}.")
        return ("Boutique réactivée", f"Votre boutique{_shop_suffix_fr(shop_name)} a été réactivée.")

    if kind == "user-suspended":
        if is_ar:
            suffix = f" السبب: {reason}." if reason else ""
            return ("تم تعليق حسابك", f"تم تعليق حسابك على فرصة.{suffix}")
        suffix = f" Motif : {reason}." if reason else ""
        return ("Compte suspendu", f"Votre compte FORSA a été suspendu.{suffix}")

    if kind == "user-reactivated":
        if is_ar:
            return ("تمت إعادة تفعيل حسابك", "تمت إعادة تفعيل حسابك على فرصة.")
        return ("Compte réactivé", "Votre compte FORSA a été réactivé.")

    if kind == "welcome":
        if is_ar:
            name_part = f" {full_name}" if full_name else ""
            return ("مرحباً بك في فرصة", f"مرحباً{name_part}! حسابك على فرصة جاهز.")
        name_part = f" {full_name}" if full_name else ""
        return ("Bienvenue sur FORSA", f"Bienvenue{name_part} ! Votre compte FORSA est prêt.")

    if kind == "offer-date-verified":
        if is_ar:
            date_part = f" ({verified_date})" if verified_date else ""
            return ("تم التحقق من العرض", f"تم التحقق من تاريخ صلاحية عرضك {offer}{date_part}.")
        date_part = f" ({verified_date})" if verified_date else ""
        return (
            "Offre vérifiée",
            f"La date de péremption de votre offre {offer} a été vérifiée{date_part}.",
        )

    if kind == "offer-manual-review":
        if is_ar:
            return ("العرض قيد المراجعة", f"عرضك {offer} قيد المراجعة اليدوية من طرف فريقنا.")
        return (
            "Offre en cours d'examen",
            f"Votre offre {offer} est en cours d'examen manuel par notre équipe.",
        )

    if kind == "offer-date-rejected":
        if is_ar:
            suffix = f" السبب: {reason}." if reason else ""
            return ("تم رفض العرض", f"تم رفض عرضك {offer}.{suffix}")
        suffix = f" Motif : {reason}." if reason else ""
        return ("Offre refusée", f"Votre offre {offer} a été refusée.{suffix}")

    if kind == "review-created":
        rating = vars_dict.get("rating")
        rating_fr = f" ({rating}/5)" if rating is not None else ""
        rating_ar = f" ({rating}/5)" if rating is not None else ""
        if is_ar:
            return (
                "تقييم جديد",
                f"تلقى متجرك{_shop_suffix_ar(shop_name)} تقييماً جديداً{rating_ar}.",
            )
        return (
            "Nouvel avis reçu",
            f"Votre boutique{_shop_suffix_fr(shop_name)} a reçu un nouvel avis{rating_fr}.",
        )

    raise ValueError(f"Unknown notification kind: {kind}")
