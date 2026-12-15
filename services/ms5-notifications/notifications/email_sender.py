"""Expéditeurs e-mail MS5 : SMTP (prod), Mailpit (dev local) et journalisation masquée."""
from __future__ import annotations

import logging
import smtplib
from email.message import EmailMessage

from django.conf import settings

from notifications.email_templates import render_email
from ops.masking import mask_email

logger = logging.getLogger(__name__)


def sanitize_smtp_error(err: BaseException | str, to: str) -> str:
    raw = str(err) if err is not None else "SMTP_SEND_FAILED"
    message = raw.replace(to, mask_email(to))
    smtp_pass = getattr(settings, "SMTP_PASS", "")
    if smtp_pass:
        message = message.replace(smtp_pass, "[redacted]")
    return message


class LogMaskedEmailSender:
    def send(
        self,
        *,
        to: str,
        template: str,
        code: str | None = None,
        delay_hours: int | None = None,
        data: dict | None = None,
        locale: str = "fr",
    ) -> bool:
        merged = dict(data or {})
        if code is not None:
            merged.setdefault("code", code)
        if delay_hours is not None:
            merged.setdefault("delayHours", delay_hours)
        rendered = render_email(template, merged, locale)
        logger.info(
            "[EMAIL] to=%s template=%s subject=%s",
            mask_email(to),
            template,
            rendered.subject,
        )
        return True


class SmtpEmailSender:
    def send(
        self,
        *,
        to: str,
        template: str,
        code: str | None = None,
        delay_hours: int | None = None,
        data: dict | None = None,
        locale: str = "fr",
    ) -> bool:
        if not settings.SMTP_HOST:
            logger.warning(
                "[EmailSender:SMTP] SMTP_HOST non configuré — envoi ignoré sans échec pour %s (template=%s).",
                mask_email(to),
                template,
            )
            return False

        merged = dict(data or {})
        if code is not None:
            merged.setdefault("code", code)
        if delay_hours is not None:
            merged.setdefault("delayHours", delay_hours)
        rendered = render_email(template, merged, locale)

        msg = EmailMessage()
        msg["Subject"] = rendered.subject
        msg["From"] = settings.MAIL_FROM
        msg["To"] = to
        msg.set_content(rendered.text)
        msg.add_alternative(rendered.html, subtype="html")

        is_mailpit = settings.EMAIL_DRIVER == "mailpit"
        timeout = int(getattr(settings, "EMAIL_TIMEOUT", 10))

        try:
            if not is_mailpit and settings.SMTP_PORT == 465:
                with smtplib.SMTP_SSL(
                    settings.SMTP_HOST, settings.SMTP_PORT, timeout=timeout
                ) as smtp:
                    if settings.SMTP_USER and settings.SMTP_PASS:
                        smtp.login(settings.SMTP_USER, settings.SMTP_PASS)
                    smtp.send_message(msg)
            else:
                with smtplib.SMTP(
                    settings.SMTP_HOST, settings.SMTP_PORT, timeout=timeout
                ) as smtp:
                    if not is_mailpit:
                        smtp.starttls()
                        if settings.SMTP_USER and settings.SMTP_PASS:
                            smtp.login(settings.SMTP_USER, settings.SMTP_PASS)
                    smtp.send_message(msg)
            logger.info(
                "[EmailSender:SMTP] Email envoyé (template=%s) à %s",
                template,
                mask_email(to),
            )
            return True
        except Exception as exc:  # noqa: BLE001
            logger.error(
                "[EmailSender:SMTP] Erreur envoi à %s: %s",
                mask_email(to),
                sanitize_smtp_error(exc, to),
            )
            return False


def create_email_sender():
    if settings.EMAIL_DRIVER in {"smtp", "mailpit"}:
        return SmtpEmailSender()
    return LogMaskedEmailSender()
