"""Rendu multilingue (fr/ar) des modèles d'e-mail FORSA."""
from __future__ import annotations

from dataclasses import dataclass
from html import escape

VALID_AUTH_TEMPLATES = (
    "verify",
    "recovery",
    "phone-changed",
    "phone-change-pending",
    "password-reset",
    # Décisions admin notifiées directement par MS1 (vue statut boutique) ;
    # le parcours MS4 passe par les événements merchant.* (business_events).
    "merchant-approved",
    "merchant-rejected",
    "merchant-suspended",
    "merchant-reactivated",
)
VALID_TEMPLATES = VALID_AUTH_TEMPLATES  # Alias rétrocompatibilité


@dataclass(frozen=True)
class RenderedEmail:
    subject: str
    text: str
    html: str


def _esc(value: object) -> str:
    return escape("" if value is None else str(value), quote=True)


def _highlight(value: str) -> str:
    return (
        '<div style="background-color: #f3f4f6; padding: 15px; border-radius: 8px; '
        "text-align: center; font-size: 20px; font-weight: bold; letter-spacing: 2px; "
        f'color: #111827; margin: 20px 0;">{value}</div>'
    )


def _build_email(
    subject: str,
    text: str,
    is_ar: bool,
    heading: str,
    body_html: str,
) -> RenderedEmail:
    direction = " direction: rtl; text-align: right;" if is_ar else ""
    html = (
        f'<div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; '
        f'padding: 20px;{direction}"><h2 style="color: #0d9488;">{heading}</h2>{body_html}</div>'
    )
    return RenderedEmail(subject=subject, text=text, html=html)


def render_email(
    template: str,
    data: dict | None = None,
    locale: str = "fr",
) -> RenderedEmail:
    vars_dict = data or {}
    is_ar = str(locale or "fr").startswith("ar")

    if template == "verify":
        raw_code = str(vars_dict.get("code") or "")
        code = _esc(raw_code)
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — تأكيد بريدك الإلكتروني",
                f"مرحبا بك،\n\nرمز تأكيد بريدك الإلكتروني هو: {raw_code}\nهذا الرمز صالح لمدة 10 دقائق.\nلا تشارك هذا الرمز مع أي شخص.",
                True,
                "FORSA — تأكيد بريدك الإلكتروني",
                "<p>مرحباً بك في منصة FORSA،</p><p>رمز التأكيد الخاص بك هو:</p>"
                f"{_highlight(code)}"
                '<p style="color: #6b7280; font-size: 14px;">⏱️ هذا الرمز صالح لمدة 10 دقائق. لا تشارك هذا الرمز مع أي شخص.</p>',
            )
        return _build_email(
            "FORSA — Vérification de votre adresse e-mail",
            f"Bonjour,\n\nVotre code de vérification FORSA est : {raw_code}\n\nCe code est valable 10 minutes.\nNe partagez jamais ce code.",
            False,
            "FORSA — Vérification de votre compte",
            "<p>Bonjour,</p><p>Voici votre code de vérification pour confirmer votre adresse e-mail sur FORSA :</p>"
            f"{_highlight(code)}"
            '<p style="color: #6b7280; font-size: 14px;">⏱️ Ce code est valable pendant 10 minutes. Ne partagez jamais ce code.</p>',
        )

    if template == "recovery":
        raw_code = str(vars_dict.get("code") or "")
        code = _esc(raw_code)
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — استعادة الحساب",
                f"مرحبا،\n\nتم طلب استعادة حسابك على FORSA.\nرمز الاستعادة هو: {raw_code}\nهذا الرمز صالح لمدة 15 دقيقة.\nإذا لم تكن أنت صاحب هذا الطلب، يمكنك تجاهل هذه الرسالة بأمان.",
                True,
                "FORSA — استعادة حسابك",
                "<p>مرحباً،</p><p>تم طلب رمز لاستعادة حسابك وتعيين رقم هاتف جديد على منصة FORSA:</p>"
                f"{_highlight(code)}"
                '<p style="color: #6b7280; font-size: 14px;">⏱️ هذا الرمز صالح لمدة 15 دقيقة. إذا لم تكن صاحب هذا الطلب، يمكنك تجاهل هذه الرسالة بأمان.</p>',
            )
        return _build_email(
            "FORSA — Récupération de votre compte",
            f"Bonjour,\n\nUne demande de récupération a été initiée pour votre compte FORSA.\nVotre code de récupération est : {raw_code}\n\nCe code est valable 15 minutes.\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.",
            False,
            "FORSA — Récupération de votre compte",
            "<p>Bonjour,</p><p>Une demande de récupération de compte a été demandée. Utilisez le code ci-dessous pour poursuivre :</p>"
            f"{_highlight(code)}"
            '<p style="color: #6b7280; font-size: 14px;">⏱️ Ce code est valable pendant 15 minutes. Si vous n\'êtes pas à l\'origine de cette demande, ignorez cet e-mail.</p>',
        )

    if template == "phone-changed":
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — تم تغيير رقم الهاتف بنجاح",
                "مرحبا،\n\nتم تحديث رقم الهاتف المرتبط بحسابك على FORSA بنجاح.\nإذا لم تكن أنت من قام بهذا الإجراء، يرجى الاتصال بالدعم فوراً.",
                True,
                "FORSA — تم تغيير رقم الهاتف",
                "<p>مرحباً،</p><p>تم تحديث رقم الهاتف المرتبط بحسابك بنجاح.</p>"
                '<p style="color: #ef4444; font-size: 14px;">⚠️ إذا لم تكن أنت صاحب هذا التغيير، يرجى التواصل مع فريق الدعم فوراً لحماية حسابك.</p>',
            )
        return _build_email(
            "FORSA — Numéro de téléphone mis à jour",
            "Bonjour,\n\nLe numéro de téléphone associé à votre compte FORSA a été mis à jour avec succès.\nSi vous n'êtes pas à l'origine de cette modification, contactez immédiatement le support.",
            False,
            "FORSA — Numéro de téléphone mis à jour",
            "<p>Bonjour,</p><p>Le numéro de téléphone lié à votre compte FORSA a bien été mis à jour.</p>"
            '<p style="color: #ef4444; font-size: 14px;">⚠️ Si vous n\'êtes pas à l\'origine de cette modification, contactez immédiatement l\'équipe support FORSA.</p>',
        )

    if template == "phone-change-pending":
        delay = vars_dict.get("delayHours") or 24
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — طلب تغيير رقم هاتف المتجر قيد الانتظار",
                f"مرحبا،\n\nتم استلام طلب تغيير رقم الهاتف لمتجرك المعتمد على FORSA.\nلدواعي الأمان، سيتم تفعيل الرقم الجديد بعد انقضاء {delay} ساعة.\nإذا لم تكن أنت من قام بهذا الطلب، تواصل فوراً مع الدعم لإلغائه: support@forsa.dz",
                True,
                "FORSA — طلب تغيير رقم هاتف المتجر",
                "<p>مرحباً،</p><p>تم استلام طلب تغيير رقم الهاتف لمتجرك المعتمد على FORSA.</p>"
                f"<p>🔒 <strong>إجراء أمني :</strong> سيصبح الرقم الجديد نشطاً بعد انقضاء مهلة أمان مدتها <strong>{_esc(delay)} ساعة</strong>.</p>"
                '<p style="color: #ef4444; font-size: 14px;">⚠️ إذا لم تكن أنت من طلب هذا التغيير، يرجى التواصل فوراً مع الدعم لإيقاف هذه العملية وحماية متجرك: support@forsa.dz</p>',
            )
        return _build_email(
            "FORSA — Changement de numéro de téléphone en attente (Sécurité boutique)",
            f"Bonjour,\n\nUne demande de changement de numéro a été validée pour votre boutique approuvée sur FORSA.\nPar mesure de sécurité, le nouveau numéro deviendra actif dans un délai de {delay} heures.\nSi vous n'êtes pas à l'origine de cette demande, contactez immédiatement le support pour annuler l'opération: support@forsa.dz",
            False,
            "FORSA — Sécurité Commerçant : Changement de numéro en attente",
            "<p>Bonjour,</p><p>Une demande de changement de numéro de téléphone a été enregistrée pour votre boutique vérifiée sur FORSA.</p>"
            f"<p>🔒 <strong>Délai de sécurité :</strong> Pour protéger votre boutique et vos réservations, le nouveau numéro ne sera activé que dans <strong>{_esc(delay)} heures</strong>.</p>"
            '<p style="color: #ef4444; font-size: 14px;">⚠️ Si vous n\'êtes pas à l\'origine de cette demande, contactez immédiatement l\'assistance FORSA pour bloquer la modification: support@forsa.dz</p>',
        )

    if template == "password-reset":
        raw_url = str(vars_dict.get("resetUrl") or "")
        url_html = _esc(raw_url)
        button = (
            '<p style="text-align: center; margin: 24px 0;">'
            f'<a href="{url_html}" style="background-color: #0b2c25; color: #ffffff; '
            'padding: 12px 28px; border-radius: 100px; text-decoration: none; '
            'font-weight: bold; display: inline-block;">Réinitialiser mon mot de passe</a></p>'
        )
        if is_ar:
            button_ar = button.replace(
                "Réinitialiser mon mot de passe", "إعادة تعيين كلمة المرور"
            )
            return _build_email(
                "فرصة (FORSA) — إعادة تعيين كلمة المرور",
                f"مرحبا،\n\nتم طلب إعادة تعيين كلمة المرور لحسابك على FORSA.\nاضغط على الرابط التالي لاختيار كلمة مرور جديدة (صالح لمدة ساعة واحدة، استعمال واحد):\n{raw_url}\nإذا لم تكن أنت صاحب هذا الطلب، يمكنك تجاهل هذه الرسالة بأمان ولن يتغير شيء.",
                True,
                "FORSA — إعادة تعيين كلمة المرور",
                "<p>مرحباً،</p><p>تم طلب إعادة تعيين كلمة المرور لحسابك. اضغط على الزر لاختيار كلمة مرور جديدة:</p>"
                f"{button_ar}"
                f'<p>أو انسخ هذا الرابط في متصفحك:<br>{url_html}</p>'
                '<p style="color: #6b7280; font-size: 14px;">⏱️ هذا الرابط صالح لمدة ساعة واحدة فقط ولا يمكن استخدامه إلا مرة واحدة. إذا لم تكن أنت صاحب هذا الطلب، تجاهل هذه الرسالة بأمان.</p>',
            )
        return _build_email(
            "FORSA — Réinitialisation de votre mot de passe",
            f"Bonjour,\n\nUne réinitialisation de mot de passe a été demandée pour votre compte FORSA.\nCliquez sur le lien suivant pour choisir un nouveau mot de passe (valable 1 heure, usage unique) :\n{raw_url}\n\nSi vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : votre mot de passe ne sera pas modifié.",
            False,
            "FORSA — Réinitialisation de votre mot de passe",
            "<p>Bonjour,</p><p>Une réinitialisation de mot de passe a été demandée pour votre compte FORSA. Cliquez sur le bouton ci-dessous pour choisir un nouveau mot de passe :</p>"
            f"{button}"
            f'<p>Ou copiez ce lien dans votre navigateur :<br><a href="{url_html}">{url_html}</a></p>'
            '<p style="color: #6b7280; font-size: 14px;">⏱️ Ce lien est valable 1 heure et ne peut être utilisé qu’une seule fois. Si vous n’êtes pas à l’origine de cette demande, ignorez cet e-mail en toute sécurité.</p>',
        )

    if template == "reservation-created":
        raw_res = str(vars_dict.get("reservationId") or "")
        raw_shop = str(vars_dict.get("shopName") or "")
        raw_code = str(vars_dict.get("code") or "")
        res_id = _esc(raw_res)
        shop_name = _esc(raw_shop)
        code = _esc(raw_code)
        if is_ar:
            shop_txt = f" لدى {raw_shop}" if raw_shop else ""
            shop_html = f" لدى <strong>{shop_name}</strong>" if raw_shop else ""
            return _build_email(
                "فرصة (FORSA) — تم تأكيد الحجز",
                f"مرحبا،\n\nتم تأكيد حجزك {raw_res}{shop_txt}.\nرمز الاستلام: {raw_code}\nاحتفظ بهذا الرمز لاستلام طلبك.",
                True,
                "FORSA — تم تأكيد الحجز",
                f"<p>مرحباً،</p><p>تم تأكيد حجزك {res_id}{shop_html}.</p>{_highlight(code)}"
                '<p style="color: #6b7280; font-size: 14px;">احتفظ برمز الاستلام هذا عند الحضور لاستلام طلبك.</p>',
            )
        shop_txt = f" auprès de {raw_shop}" if raw_shop else ""
        shop_html = f" auprès de <strong>{shop_name}</strong>" if raw_shop else ""
        return _build_email(
            "FORSA — Réservation confirmée",
            f"Bonjour,\n\nVotre réservation {raw_res}{shop_txt} est confirmée.\nCode de retrait : {raw_code}\n\nPrésentez ce code lors de la récupération.",
            False,
            "FORSA — Réservation confirmée",
            f"<p>Bonjour,</p><p>Votre réservation {res_id}{shop_html} est confirmée.</p>{_highlight(code)}"
            '<p style="color: #6b7280; font-size: 14px;">Présentez ce code de retrait lors de la récupération de votre commande.</p>',
        )

    if template == "reservation-accepted":
        raw_res = str(vars_dict.get("reservationId") or "")
        raw_shop = str(vars_dict.get("shopName") or "")
        res_id = _esc(raw_res)
        shop_name = _esc(raw_shop)
        if is_ar:
            shop_txt = f" لدى {raw_shop}" if raw_shop else ""
            shop_html = f" لدى <strong>{shop_name}</strong>" if raw_shop else ""
            return _build_email(
                "فرصة (FORSA) — تم قبول الحجز",
                f"مرحبا،\n\nتم قبول حجزك {raw_res}{shop_txt} من طرف التاجر.",
                True,
                "FORSA — تم قبول الحجز",
                f"<p>مرحباً،</p><p>تم قبول حجزك {res_id}{shop_html} من طرف التاجر.</p>",
            )
        shop_txt = f" auprès de {raw_shop}" if raw_shop else ""
        shop_html = f" auprès de <strong>{shop_name}</strong>" if raw_shop else ""
        return _build_email(
            "FORSA — Réservation acceptée",
            f"Bonjour,\n\nVotre réservation {raw_res}{shop_txt} a été acceptée par le commerçant.",
            False,
            "FORSA — Réservation acceptée",
            f"<p>Bonjour,</p><p>Votre réservation {res_id}{shop_html} a été acceptée par le commerçant.</p>",
        )

    if template == "reservation-refused":
        raw_res = str(vars_dict.get("reservationId") or "")
        raw_shop = str(vars_dict.get("shopName") or "")
        res_id = _esc(raw_res)
        shop_name = _esc(raw_shop)
        if is_ar:
            shop_txt = f" لدى {raw_shop}" if raw_shop else ""
            shop_html = f" لدى <strong>{shop_name}</strong>" if raw_shop else ""
            return _build_email(
                "فرصة (FORSA) — تم رفض الحجز",
                f"مرحبا،\n\nنأسف، تم رفض حجزك {raw_res}{shop_txt}.",
                True,
                "FORSA — تم رفض الحجز",
                f"<p>مرحباً،</p><p>نأسف، تم رفض حجزك {res_id}{shop_html}.</p>",
            )
        shop_txt = f" auprès de {raw_shop}" if raw_shop else ""
        shop_html = f" auprès de <strong>{shop_name}</strong>" if raw_shop else ""
        return _build_email(
            "FORSA — Réservation refusée",
            f"Bonjour,\n\nVotre réservation {raw_res}{shop_txt} a été refusée par le commerçant.",
            False,
            "FORSA — Réservation refusée",
            f"<p>Bonjour,</p><p>Votre réservation {res_id}{shop_html} a été refusée par le commerçant.</p>",
        )

    if template == "reservation-cancelled":
        raw_res = str(vars_dict.get("reservationId") or "")
        raw_shop = str(vars_dict.get("shopName") or "")
        res_id = _esc(raw_res)
        shop_name = _esc(raw_shop)
        if is_ar:
            shop_txt = f" لدى {raw_shop}" if raw_shop else ""
            shop_html = f" لدى <strong>{shop_name}</strong>" if raw_shop else ""
            return _build_email(
                "فرصة (FORSA) — تم إلغاء الحجز",
                f"مرحبا،\n\nتم إلغاء حجزك {raw_res}{shop_txt}.",
                True,
                "FORSA — تم إلغاء الحجز",
                f"<p>مرحباً،</p><p>تم إلغاء حجزك {res_id}{shop_html}.</p>",
            )
        shop_txt = f" auprès de {raw_shop}" if raw_shop else ""
        shop_html = f" auprès de <strong>{shop_name}</strong>" if raw_shop else ""
        return _build_email(
            "FORSA — Réservation annulée",
            f"Bonjour,\n\nVotre réservation {raw_res}{shop_txt} a été annulée.",
            False,
            "FORSA — Réservation annulée",
            f"<p>Bonjour,</p><p>Votre réservation {res_id}{shop_html} a été annulée.</p>",
        )

    if template == "reservation-picked-up":
        raw_res = str(vars_dict.get("reservationId") or "")
        res_id = _esc(raw_res)
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — تم استلام الطلب",
                f"مرحبا،\n\nتم استلام حجزك {raw_res} بنجاح. شكراً لاستخدامك فرصة.",
                True,
                "FORSA — تم استلام الطلب",
                f"<p>مرحباً،</p><p>تم استلام حجزك {res_id} بنجاح. شكراً لاستخدامك فرصة.</p>",
            )
        return _build_email(
            "FORSA — Réservation récupérée",
            f"Bonjour,\n\nVotre réservation {raw_res} a bien été récupérée. Merci d'utiliser FORSA.",
            False,
            "FORSA — Réservation récupérée",
            f"<p>Bonjour,</p><p>Votre réservation {res_id} a bien été récupérée. Merci d'utiliser FORSA.</p>",
        )

    if template == "reservation-expired":
        raw_res = str(vars_dict.get("reservationId") or "")
        res_id = _esc(raw_res)
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — انتهت صلاحية الحجز",
                f"مرحبا،\n\nانتهت صلاحية حجزك {raw_res} دون استلامه.",
                True,
                "FORSA — انتهت صلاحية الحجز",
                f"<p>مرحباً،</p><p>انتهت صلاحية حجزك {res_id} دون استلامه.</p>",
            )
        return _build_email(
            "FORSA — Réservation expirée",
            f"Bonjour,\n\nVotre réservation {raw_res} a expiré sans être récupérée.",
            False,
            "FORSA — Réservation expirée",
            f"<p>Bonjour,</p><p>Votre réservation {res_id} a expiré sans être récupérée.</p>",
        )

    if template == "merchant-reservation-created":
        raw_res = str(vars_dict.get("reservationId") or "")
        raw_offer = str(vars_dict.get("offerId") or "")
        raw_qty = vars_dict.get("quantity")
        res_id = _esc(raw_res)
        offer_id = _esc(raw_offer)
        qty_html = f" <strong>{_esc(raw_qty)}</strong>" if raw_qty is not None else ""
        if is_ar:
            qty_txt = f" بكمية {raw_qty}" if raw_qty is not None else ""
            qty_body = f" بكمية{qty_html}" if raw_qty is not None else ""
            return _build_email(
                "فرصة (FORSA) — حجز جديد",
                f"مرحبا،\n\nتلقيت حجزاً جديداً ({raw_res}) على العرض {raw_offer}{qty_txt}.",
                True,
                "FORSA — حجز جديد",
                f"<p>مرحباً،</p><p>تلقيت حجزاً جديداً <strong>{res_id}</strong> على العرض {offer_id}{qty_body}.</p>",
            )
        qty_txt = f" pour une quantité de {raw_qty}" if raw_qty is not None else ""
        qty_body = f" pour une quantité de{qty_html}" if raw_qty is not None else ""
        return _build_email(
            "FORSA — Nouvelle réservation reçue",
            f"Bonjour,\n\nVous avez reçu une nouvelle réservation ({raw_res}) sur l'offre {raw_offer}{qty_txt}.",
            False,
            "FORSA — Nouvelle réservation reçue",
            f"<p>Bonjour,</p><p>Vous avez reçu une nouvelle réservation <strong>{res_id}</strong> sur l'offre {offer_id}{qty_body}.</p>",
        )

    if template == "merchant-reservation-cancelled":
        raw_res = str(vars_dict.get("reservationId") or "")
        raw_offer = str(vars_dict.get("offerId") or "")
        res_id = _esc(raw_res)
        offer_id = _esc(raw_offer)
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — ألغى العميل الحجز",
                f"مرحبا،\n\nقام العميل بإلغاء الحجز {raw_res} على العرض {raw_offer}.",
                True,
                "FORSA — ألغى العميل الحجز",
                f"<p>مرحباً،</p><p>قام العميل بإلغاء الحجز <strong>{res_id}</strong> على العرض {offer_id}.</p>",
            )
        return _build_email(
            "FORSA — Réservation annulée par le client",
            f"Bonjour,\n\nLe client a annulé la réservation {raw_res} sur l'offre {raw_offer}.",
            False,
            "FORSA — Réservation annulée par le client",
            f"<p>Bonjour,</p><p>Le client a annulé la réservation <strong>{res_id}</strong> sur l'offre {offer_id}.</p>",
        )

    if template == "merchant-approved":
        raw_shop = str(vars_dict.get("shopName") or "")
        shop_html = f" <strong>{_esc(raw_shop)}</strong>" if raw_shop else ""
        if is_ar:
            shop_txt = f" {raw_shop}" if raw_shop else ""
            return _build_email(
                "فرصة (FORSA) — تمت الموافقة على متجرك",
                f"مرحبا،\n\nتمت الموافقة على متجرك{shop_txt}. يمكنك الآن نشر عروضك.",
                True,
                "FORSA — تمت الموافقة على متجرك",
                f"<p>مرحباً،</p><p>تمت الموافقة على متجرك{shop_html}. يمكنك الآن نشر عروضك على فرصة.</p>",
            )
        shop_txt = f" {raw_shop}" if raw_shop else ""
        return _build_email(
            "FORSA — Boutique approuvée",
            f"Bonjour,\n\nVotre boutique{shop_txt} a été approuvée. Vous pouvez désormais publier vos offres.",
            False,
            "FORSA — Boutique approuvée",
            f"<p>Bonjour,</p><p>Votre boutique{shop_html} a été approuvée. Vous pouvez désormais publier vos offres sur FORSA.</p>",
        )

    if template == "merchant-rejected":
        raw_shop = str(vars_dict.get("shopName") or "")
        raw_reason = str(vars_dict.get("reason") or "")
        shop_html = f" pour <strong>{_esc(raw_shop)}</strong>" if raw_shop else ""
        reason_html = _esc(raw_reason)
        if is_ar:
            shop_txt = f" {raw_shop}" if raw_shop else ""
            shop_ar_html = f" <strong>{_esc(raw_shop)}</strong>" if raw_shop else ""
            reason_txt = f"\nالسبب: {raw_reason}" if raw_reason else ""
            reason_p = f"<p><strong>السبب:</strong> {reason_html}</p>" if raw_reason else ""
            return _build_email(
                "فرصة (FORSA) — تم رفض طلب التاجر",
                f"مرحبا،\n\nنأسف، تم رفض طلب متجرك{shop_txt}.{reason_txt}",
                True,
                "FORSA — تم رفض طلب التاجر",
                f"<p>مرحباً،</p><p>نأسف، تم رفض طلب متجرك{shop_ar_html}.</p>{reason_p}",
            )
        shop_txt = f" pour {raw_shop}" if raw_shop else ""
        reason_txt = f"\nMotif : {raw_reason}" if raw_reason else ""
        reason_p = f"<p><strong>Motif :</strong> {reason_html}</p>" if raw_reason else ""
        return _build_email(
            "FORSA — Dossier commerçant refusé",
            f"Bonjour,\n\nNous sommes désolés, votre dossier{shop_txt} a été refusé.{reason_txt}",
            False,
            "FORSA — Dossier commerçant refusé",
            f"<p>Bonjour,</p><p>Nous sommes désolés, votre dossier{shop_html} a été refusé.</p>{reason_p}",
        )

    if template == "merchant-suspended":
        raw_shop = str(vars_dict.get("shopName") or "")
        raw_reason = str(vars_dict.get("reason") or "")
        shop_html = f" <strong>{_esc(raw_shop)}</strong>" if raw_shop else ""
        reason_html = _esc(raw_reason)
        if is_ar:
            shop_txt = f" {raw_shop}" if raw_shop else ""
            reason_txt = f"\nالسبب: {raw_reason}" if raw_reason else ""
            reason_p = f"<p><strong>السبب:</strong> {reason_html}</p>" if raw_reason else ""
            return _build_email(
                "فرصة (FORSA) — تم تعليق متجرك",
                f"مرحبا،\n\nتم تعليق متجرك{shop_txt}.{reason_txt}",
                True,
                "FORSA — تم تعليق متجرك",
                f"<p>مرحباً،</p><p>تم تعليق متجرك{shop_html}.</p>{reason_p}",
            )
        shop_txt = f" {raw_shop}" if raw_shop else ""
        reason_txt = f"\nMotif : {raw_reason}" if raw_reason else ""
        reason_p = f"<p><strong>Motif :</strong> {reason_html}</p>" if raw_reason else ""
        return _build_email(
            "FORSA — Boutique suspendue",
            f"Bonjour,\n\nVotre boutique{shop_txt} a été suspendue.{reason_txt}",
            False,
            "FORSA — Boutique suspendue",
            f"<p>Bonjour,</p><p>Votre boutique{shop_html} a été suspendue.</p>{reason_p}",
        )

    if template == "merchant-reactivated":
        raw_shop = str(vars_dict.get("shopName") or "")
        shop_html = f" <strong>{_esc(raw_shop)}</strong>" if raw_shop else ""
        if is_ar:
            shop_txt = f" {raw_shop}" if raw_shop else ""
            return _build_email(
                "فرصة (FORSA) — تمت إعادة تفعيل متجرك",
                f"مرحبا،\n\nتمت إعادة تفعيل متجرك{shop_txt}. يمكنك من جديد نشر عروضك.",
                True,
                "FORSA — تمت إعادة تفعيل متجرك",
                f"<p>مرحباً،</p><p>تمت إعادة تفعيل متجرك{shop_html}. يمكنك من جديد نشر عروضك.</p>",
            )
        shop_txt = f" {raw_shop}" if raw_shop else ""
        return _build_email(
            "FORSA — Boutique réactivée",
            f"Bonjour,\n\nVotre boutique{shop_txt} a été réactivée. Vous pouvez de nouveau publier vos offres.",
            False,
            "FORSA — Boutique réactivée",
            f"<p>Bonjour,</p><p>Votre boutique{shop_html} a été réactivée. Vous pouvez de nouveau publier vos offres.</p>",
        )

    if template == "user-suspended":
        raw_name = str(vars_dict.get("fullName") or "")
        raw_reason = str(vars_dict.get("reason") or "")
        name_html = f" <strong>{_esc(raw_name)}</strong>" if raw_name else ""
        reason_html = _esc(raw_reason)
        if is_ar:
            name_txt = f" {raw_name}" if raw_name else ""
            reason_txt = f"\nالسبب: {raw_reason}" if raw_reason else ""
            reason_p = f"<p><strong>السبب:</strong> {reason_html}</p>" if raw_reason else ""
            return _build_email(
                "فرصة (FORSA) — تم تعليق حسابك",
                f"مرحبا{name_txt},\n\nتم تعليق حسابك على فرصة.{reason_txt}",
                True,
                "FORSA — تم تعليق حسابك",
                f"<p>مرحباً{name_html},</p><p>تم تعليق حسابك على فرصة.</p>{reason_p}",
            )
        name_txt = f" {raw_name}" if raw_name else ""
        reason_txt = f"\nMotif : {raw_reason}" if raw_reason else ""
        reason_p = f"<p><strong>Motif :</strong> {reason_html}</p>" if raw_reason else ""
        return _build_email(
            "FORSA — Compte suspendu",
            f"Bonjour{name_txt},\n\nVotre compte FORSA a été suspendu.{reason_txt}",
            False,
            "FORSA — Compte suspendu",
            f"<p>Bonjour{name_html},</p><p>Votre compte FORSA a été suspendu.</p>{reason_p}",
        )

    if template == "user-reactivated":
        raw_name = str(vars_dict.get("fullName") or "")
        name_html = f" <strong>{_esc(raw_name)}</strong>" if raw_name else ""
        if is_ar:
            name_txt = f" {raw_name}" if raw_name else ""
            return _build_email(
                "فرصة (FORSA) — تمت إعادة تفعيل حسابك",
                f"مرحبا{name_txt},\n\nتمت إعادة تفعيل حسابك على فرصة.",
                True,
                "FORSA — تمت إعادة تفعيل حسابك",
                f"<p>مرحباً{name_html},</p><p>تمت إعادة تفعيل حسابك على فرصة.</p>",
            )
        name_txt = f" {raw_name}" if raw_name else ""
        return _build_email(
            "FORSA — Compte réactivé",
            f"Bonjour{name_txt},\n\nVotre compte FORSA a été réactivé.",
            False,
            "FORSA — Compte réactivé",
            f"<p>Bonjour{name_html},</p><p>Votre compte FORSA a été réactivé.</p>",
        )

    if template == "welcome":
        raw_name = str(vars_dict.get("fullName") or "")
        name_html = f" <strong>{_esc(raw_name)}</strong>" if raw_name else ""
        if is_ar:
            name_txt = f" {raw_name}" if raw_name else ""
            return _build_email(
                "فرصة (FORSA) — مرحباً بك",
                f"مرحبا{name_txt}!\n\nحسابك على فرصة جاهز.",
                True,
                "FORSA — مرحباً بك",
                f"<p>مرحباً{name_html}!</p><p>حسابك على فرصة جاهز.</p>",
            )
        name_txt = f" {raw_name}" if raw_name else ""
        return _build_email(
            "FORSA — Bienvenue",
            f"Bonjour{name_txt},\n\nBienvenue sur FORSA ! Votre compte est prêt.",
            False,
            "FORSA — Bienvenue",
            f"<p>Bonjour{name_html},</p><p>Bienvenue sur FORSA ! Votre compte est prêt.</p>",
        )

    if template == "offer-date-verified":
        raw_offer = str(vars_dict.get("offerId") or "")
        raw_date = str(vars_dict.get("verifiedDate") or "")
        offer_id = _esc(raw_offer)
        date_html = f" ({_esc(raw_date)})" if raw_date else ""
        date_txt = f" ({raw_date})" if raw_date else ""
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — تم التحقق من عرضك",
                f"مرحبا،\n\nتم التحقق من تاريخ صلاحية عرضك {raw_offer}{date_txt}.",
                True,
                "FORSA — تم التحقق من عرضك",
                f"<p>مرحباً،</p><p>تم التحقق من تاريخ صلاحية عرضك <strong>{offer_id}</strong>{date_html}.</p>",
            )
        return _build_email(
            "FORSA — Offre vérifiée",
            f"Bonjour,\n\nLa date de péremption de votre offre {raw_offer} a été vérifiée{date_txt}.",
            False,
            "FORSA — Offre vérifiée",
            f"<p>Bonjour,</p><p>La date de péremption de votre offre <strong>{offer_id}</strong> a été vérifiée{date_html}.</p>",
        )

    if template == "offer-manual-review":
        raw_offer = str(vars_dict.get("offerId") or "")
        offer_id = _esc(raw_offer)
        if is_ar:
            return _build_email(
                "فرصة (FORSA) — عرضك قيد المراجعة",
                f"مرحبا،\n\nعرضك {raw_offer} قيد المراجعة اليدوية من طرف فريقنا. سيتم إشعارك بالنتيجة.",
                True,
                "FORSA — عرضك قيد المراجعة",
                f"<p>مرحباً،</p><p>عرضك <strong>{offer_id}</strong> قيد المراجعة اليدوية من طرف فريقنا. سيتم إشعارك بالنتيجة.</p>",
            )
        return _build_email(
            "FORSA — Offre en cours d’examen",
            f"Bonjour,\n\nVotre offre {raw_offer} est en cours d'examen manuel par notre équipe. Vous serez informé du résultat.",
            False,
            "FORSA — Offre en cours d’examen",
            f"<p>Bonjour,</p><p>Votre offre <strong>{offer_id}</strong> est en cours d'examen manuel par notre équipe. Vous serez informé du résultat.</p>",
        )

    if template == "offer-date-rejected":
        raw_offer = str(vars_dict.get("offerId") or "")
        raw_reason = str(vars_dict.get("reason") or "")
        offer_id = _esc(raw_offer)
        reason_html = _esc(raw_reason)
        if is_ar:
            reason_txt = f"\nالسبب: {raw_reason}" if raw_reason else ""
            reason_p = f"<p><strong>السبب:</strong> {reason_html}</p>" if raw_reason else ""
            return _build_email(
                "فرصة (FORSA) — تم رفض عرضك",
                f"مرحبا،\n\nتم رفض عرضك {raw_offer}.{reason_txt}",
                True,
                "FORSA — تم رفض عرضك",
                f"<p>مرحباً،</p><p>تم رفض عرضك <strong>{offer_id}</strong>.</p>{reason_p}",
            )
        reason_txt = f"\nMotif : {raw_reason}" if raw_reason else ""
        reason_p = f"<p><strong>Motif :</strong> {reason_html}</p>" if raw_reason else ""
        return _build_email(
            "FORSA — Offre refusée",
            f"Bonjour,\n\nVotre offre {raw_offer} a été refusée.{reason_txt}",
            False,
            "FORSA — Offre refusée",
            f"<p>Bonjour,</p><p>Votre offre <strong>{offer_id}</strong> a été refusée.</p>{reason_p}",
        )

    if template == "review-created":
        raw_shop = str(vars_dict.get("shopName") or "")
        raw_rating = vars_dict.get("rating")
        shop_html = f" <strong>{_esc(raw_shop)}</strong>" if raw_shop else ""
        rating_txt = f" ({raw_rating}/5)" if raw_rating is not None else ""
        rating_html = f" (<strong>{_esc(raw_rating)}/5</strong>)" if raw_rating is not None else ""
        if is_ar:
            shop_txt = f" {raw_shop}" if raw_shop else ""
            return _build_email(
                "فرصة (FORSA) — تقييم جديد لمتجرك",
                f"مرحبا،\n\nتلقى متجرك{shop_txt} تقييماً جديداً{rating_txt}.",
                True,
                "FORSA — تقييم جديد",
                f"<p>مرحباً،</p><p>تلقى متجرك{shop_html} تقييماً جديداً{rating_html}.</p>",
            )
        shop_txt = f" {raw_shop}" if raw_shop else ""
        return _build_email(
            "FORSA — Nouvel avis reçu",
            f"Bonjour,\n\nVotre boutique{shop_txt} a reçu un nouvel avis{rating_txt}.",
            False,
            "FORSA — Nouvel avis reçu",
            f"<p>Bonjour,</p><p>Votre boutique{shop_html} a reçu un nouvel avis{rating_html}.</p>",
        )

    if template == "admin-user-registered":
        raw_name = str(vars_dict.get("fullName") or "Nouvel utilisateur")
        raw_email = str(vars_dict.get("email") or "non renseigné")
        raw_role = str(vars_dict.get("role") or "CUSTOMER")
        raw_uid = str(vars_dict.get("userId") or "")
        name_html = _esc(raw_name)
        email_html = _esc(raw_email)
        role_html = _esc(raw_role)
        uid_html = _esc(raw_uid)
        if is_ar:
            return _build_email(
                f"فرصة (FORSA) — مستخدم جديد: {raw_name}",
                f"مرحبا،\n\nسجّل مستخدم جديد في منصة FORSA:\n- الاسم: {raw_name}\n- البريد الإلكتروني: {raw_email}\n- الدور: {raw_role}\n- المعرف: {raw_uid}",
                True,
                "FORSA — إشعار تسجيل جديد",
                "<p>مرحباً،</p><p>سجّل مستخدم جديد في منصة <strong>FORSA</strong>:</p>"
                f"<ul><li><strong>الاسم:</strong> {name_html}</li>"
                f"<li><strong>البريد الإلكتروني:</strong> {email_html}</li>"
                f"<li><strong>الدور:</strong> {role_html}</li>"
                f"<li><strong>المعرف:</strong> <code>{uid_html}</code></li></ul>",
            )
        return _build_email(
            f"FORSA — Nouvelle inscription : {raw_name}",
            f"Bonjour,\n\nUn nouvel utilisateur vient de s'inscrire sur FORSA :\n- Nom : {raw_name}\n- E-mail : {raw_email}\n- Rôle : {raw_role}\n- ID : {raw_uid}",
            False,
            "FORSA — Nouvelle inscription",
            "<p>Bonjour,</p><p>Un nouvel utilisateur vient de s'inscrire sur <strong>FORSA</strong> :</p>"
            f"<ul><li><strong>Nom :</strong> {name_html}</li>"
            f"<li><strong>E-mail :</strong> {email_html}</li>"
            f"<li><strong>Rôle :</strong> {role_html}</li>"
            f"<li><strong>ID :</strong> <code>{uid_html}</code></li></ul>",
        )

    raise ValueError(f"Unknown email template: {template}")
