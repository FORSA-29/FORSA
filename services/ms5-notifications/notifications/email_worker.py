"""Worker d'envoi et de réessai exponentiel pour les e-mails persistés."""
from __future__ import annotations

import logging
import threading
import time
from datetime import datetime, timedelta, timezone

from django.conf import settings
from django.db.models import Q

from notifications.email_consumer import _sender as default_sender
from notifications.models import Contact, Notification, NotificationChannel, NotificationStatus
from ops.masking import mask_email

logger = logging.getLogger(__name__)

MAX_BACKOFF_MS = 60 * 60 * 1000
_run_lock = threading.Lock()


def _sanitize_error(err: BaseException | str, email: str) -> str:
    raw = str(err) if err is not None else "EMAIL_SEND_FAILED"
    return raw.replace(email, "[redacted]")[:500]


def _claim(row_id, now: datetime, lease_ms: int) -> bool:
    updated = Notification.objects.filter(
        Q(next_attempt_at__isnull=True) | Q(next_attempt_at__lte=now),
        id=row_id,
        channel=NotificationChannel.EMAIL,
        status=NotificationStatus.QUEUED,
    ).update(next_attempt_at=now + timedelta(milliseconds=lease_ms))
    return updated == 1


def _mark_permanently_failed(row: Notification, error_code: str) -> None:
    Notification.objects.filter(
        id=row.id,
        channel=NotificationChannel.EMAIL,
        status=NotificationStatus.QUEUED,
    ).update(
        status=NotificationStatus.FAILED,
        attempts=row.attempts + 1,
        last_error=error_code,
        next_attempt_at=None,
    )


def _mark_failed_or_retry(
    row: Notification,
    now: datetime,
    error_code: str,
    *,
    max_attempts: int,
    retry_base_ms: int,
) -> None:
    attempts = row.attempts + 1
    if attempts >= max_attempts:
        Notification.objects.filter(
            id=row.id,
            channel=NotificationChannel.EMAIL,
            status=NotificationStatus.QUEUED,
        ).update(
            status=NotificationStatus.FAILED,
            attempts=attempts,
            last_error=error_code,
            next_attempt_at=None,
        )
        return

    backoff_ms = min(retry_base_ms * (2 ** (attempts - 1)), MAX_BACKOFF_MS)
    Notification.objects.filter(
        id=row.id,
        channel=NotificationChannel.EMAIL,
        status=NotificationStatus.QUEUED,
    ).update(
        status=NotificationStatus.QUEUED,
        attempts=attempts,
        last_error=error_code,
        next_attempt_at=now + timedelta(milliseconds=backoff_ms),
    )


def process_pending_emails(
    *,
    now: datetime | None = None,
    sender=None,
    max_attempts: int | None = None,
    retry_base_ms: int | None = None,
    lease_ms: int | None = None,
    batch_size: int | None = None,
    default_locale: str | None = None,
) -> int:
    if not _run_lock.acquire(blocking=False):
        return 0

    try:
        current_now = now or datetime.now(timezone.utc)
        active_sender = sender or default_sender
        cfg_max_attempts = max_attempts or settings.EMAIL_MAX_ATTEMPTS
        cfg_retry_base_ms = retry_base_ms or settings.EMAIL_RETRY_BASE_MS
        cfg_lease_ms = lease_ms or settings.EMAIL_SEND_LEASE_MS
        cfg_batch_size = batch_size or settings.EMAIL_BATCH_SIZE
        cfg_default_locale = default_locale or settings.EMAIL_DEFAULT_LOCALE

        due = list(
            Notification.objects.filter(
                Q(next_attempt_at__isnull=True) | Q(next_attempt_at__lte=current_now),
                channel=NotificationChannel.EMAIL,
                status=NotificationStatus.QUEUED,
            ).order_by("created_at")[:cfg_batch_size]
        )

        sent_count = 0
        for row in due:
            if not _claim(row.id, current_now, cfg_lease_ms):
                continue

            if not row.template:
                _mark_permanently_failed(row, "TEMPLATE_MISSING")
                continue

            contact = Contact.objects.filter(user_id=row.user_id).only("email").first()
            if not contact:
                logger.warning(
                    "[EmailWorker] Contact introuvable (userId=%s) — e-mail abandonné.",
                    row.user_id,
                )
                _mark_permanently_failed(row, "CONTACT_NOT_FOUND")
                continue

            if not contact.email:
                logger.warning(
                    "[EmailWorker] Contact sans e-mail (userId=%s) — e-mail abandonné.",
                    row.user_id,
                )
                _mark_permanently_failed(row, "CONTACT_EMAIL_MISSING")
                continue

            data = dict(row.data) if isinstance(row.data, dict) else {}
            locale_val = data.pop("locale", None)
            locale = (
                locale_val
                if isinstance(locale_val, str) and len(locale_val) > 0
                else cfg_default_locale
            )

            sent = False
            error_code = "EMAIL_SEND_FAILED"
            try:
                sent = active_sender.send(
                    to=contact.email,
                    template=row.template,
                    locale=locale,
                    data=data,
                )
            except Exception as exc:  # noqa: BLE001
                error_code = _sanitize_error(exc, contact.email)
                logger.error(
                    "[EmailWorker] Échec d'envoi pour %s: %s",
                    mask_email(contact.email),
                    error_code,
                )

            if not sent:
                if error_code == "EMAIL_SEND_FAILED":
                    logger.error(
                        "[EmailWorker] Envoi refusé pour %s.", mask_email(contact.email)
                    )
                _mark_failed_or_retry(
                    row,
                    current_now,
                    error_code,
                    max_attempts=cfg_max_attempts,
                    retry_base_ms=cfg_retry_base_ms,
                )
                continue

            Notification.objects.filter(
                id=row.id,
                channel=NotificationChannel.EMAIL,
                status=NotificationStatus.QUEUED,
            ).update(
                status=NotificationStatus.SENT,
                sent_at=current_now,
                last_error=None,
                next_attempt_at=None,
            )
            sent_count += 1

        return sent_count
    finally:
        _run_lock.release()


def run_forever() -> None:
    poll_seconds = max(1.0, settings.EMAIL_RETRY_POLL_MS / 1000.0)
    while True:
        try:
            process_pending_emails()
        except Exception as exc:  # noqa: BLE001
            logger.error("[EmailWorker] Erreur du cycle de réessai: %s", exc)
        time.sleep(poll_seconds)
