#!/bin/sh
set -eu

ROLE="${1:-api}"
if [ "$#" -gt 0 ]; then
  shift
fi

case "$ROLE" in
  api)
    # Run database migrations once from the API container startup path only.
    python manage.py check
    python manage.py migrate --noinput
    exec gunicorn -c gunicorn.conf.py config.wsgi:application "$@"
    ;;
  consumers)
    exec python manage.py run_consumers "$@"
    ;;
  expiration)
    exec python manage.py expire_reservations --loop --interval "${EXPIRATION_INTERVAL_SECONDS:-60}" "$@"
    ;;
  *)
    exec "$ROLE" "$@"
    ;;
esac
