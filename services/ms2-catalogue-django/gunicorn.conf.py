"""Gunicorn configuration & Consul registration lifecycle for MS2 API.

Only the Gunicorn master/arbiter runs ``when_ready`` and ``on_exit``, ensuring
the API service registers and deregisters exactly once even with multiple worker
processes, and never registers from consumer or expiration worker containers.
"""

from __future__ import annotations

import os
import tempfile
import threading

import django

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
os.environ.setdefault(
    "CONSUL_STATE_FILE",
    os.path.join(tempfile.gettempdir(), "ms2_consul_state"),
)

_consumer_stop_event = threading.Event()
_consumer_thread: threading.Thread | None = None

host = os.environ.get("HOST", "0.0.0.0")
port = os.environ.get("PORT", "3002")

bind = f"{host}:{port}"
_on_railway = bool(
    os.environ.get("RAILWAY_ENVIRONMENT") or os.environ.get("RAILWAY_PROJECT_ID")
)
workers = int(os.environ.get("GUNICORN_WORKERS", "1" if _on_railway else "2"))
threads = int(os.environ.get("GUNICORN_THREADS", "6" if _on_railway else "4"))
worker_class = "gthread"
timeout = int(os.environ.get("GUNICORN_TIMEOUT", "60"))
graceful_timeout = 10
keepalive = 5

accesslog = "-"
errorlog = "-"
loglevel = os.environ.get("LOG_LEVEL", "info").lower()


_consumer_lock_fd = None


def _acquire_consumer_leader_lock() -> bool:
    global _consumer_lock_fd
    try:
        import fcntl
    except ImportError:
        return True
    lock_path = os.path.join(tempfile.gettempdir(), "ms2_rabbitmq_consumer.lock")
    fd = open(lock_path, "w", encoding="utf-8")
    try:
        fcntl.flock(fd.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError:
        fd.close()
        return False
    _consumer_lock_fd = fd
    return True


def when_ready(server) -> None:
    """Register with Consul on master without spawning threads before fork()."""
    django.setup()
    from common.consul import register_with_consul

    register_with_consul()


def post_fork(server, worker) -> None:
    """Start MS1 key warmup and RabbitMQ consumers cleanly inside worker after fork()."""
    global _consumer_thread
    django.setup()
    from django.conf import settings

    from common.auth import refresh_ms1_public_key

    threading.Thread(
        target=refresh_ms1_public_key,
        kwargs={"force": True},
        name="ms2-pubkey-warmup",
        daemon=True,
    ).start()

    if (
        getattr(settings, "WORKER_CONSUMERS_ENABLED", True)
        and getattr(settings, "RABBITMQ_URL", "").strip()
        and (_consumer_thread is None or not _consumer_thread.is_alive())
        and _acquire_consumer_leader_lock()
    ):
        from messaging.consumers import start_consumers

        _consumer_stop_event.clear()
        _consumer_thread = threading.Thread(
            target=start_consumers,
            kwargs={"stop_event": _consumer_stop_event},
            name="ms2-rabbitmq-consumers",
            daemon=True,
        )
        _consumer_thread.start()


def worker_exit(server, worker) -> None:
    """Stop worker consumer thread and release leader lock on worker exit."""
    global _consumer_lock_fd
    _consumer_stop_event.set()
    if _consumer_lock_fd is not None:
        try:
            _consumer_lock_fd.close()
        except OSError:
            pass
        _consumer_lock_fd = None


def on_exit(server) -> None:
    """Stop RabbitMQ consumer thread and deregister cleanly from Consul on shutdown."""
    _consumer_stop_event.set()
    django.setup()
    from common.consul import deregister_from_consul

    deregister_from_consul()
    state_file = os.environ.get("CONSUL_STATE_FILE", "").strip()
    if state_file and os.path.exists(state_file):
        try:
            os.remove(state_file)
        except OSError:
            pass
