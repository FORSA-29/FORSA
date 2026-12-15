"""Géocodage Nominatim côté serveur (cache, throttle 1 req/s, quota par utilisateur)."""
from __future__ import annotations

import logging
import threading
import time
from collections import defaultdict

import requests
from django.conf import settings

logger = logging.getLogger(__name__)


class GeocoderError(Exception):
    def __init__(self, status: int, code: str, message: str):
        self.status = status
        self.code = code
        self.message = message
        super().__init__(message)


class GeocoderService:
    def __init__(self) -> None:
        self.url = (settings.NOMINATIM_URL or "https://nominatim.openstreetmap.org").rstrip("/")
        self.user_agent = settings.GEOCODER_USER_AGENT
        self.min_interval = settings.GEOCODER_MIN_INTERVAL_MS / 1000.0
        self.max_queue = settings.GEOCODER_QUEUE_MAX
        self.user_limit = settings.GEOCODER_USER_LIMIT_PER_MIN
        self._cache: dict[str, tuple[float, dict]] = {}
        self._cache_ttl = 24 * 3600
        self._lock = threading.Lock()
        self._throttle_lock = threading.Lock()
        self._last_request = 0.0
        self._waiting = 0
        self._user_requests: dict[str, list[float]] = defaultdict(list)

    def _check_user_limit(self, user_id: str) -> None:
        now = time.time()
        timestamps = [t for t in self._user_requests[user_id] if now - t < 60]
        if len(timestamps) >= self.user_limit:
            raise GeocoderError(
                429,
                "RATE_LIMITED",
                f"Limite de requêtes atteinte ({self.user_limit} recherches par minute). "
                "Veuillez patienter.",
            )
        timestamps.append(now)
        self._user_requests[user_id] = timestamps

    def _throttle(self) -> None:
        with self._throttle_lock:
            if self._waiting >= self.max_queue:
                raise GeocoderError(
                    503, "GEOCODER_UNAVAILABLE", "Service de géocodage temporairement indisponible"
                )
            self._waiting += 1
            try:
                elapsed = time.time() - self._last_request
                if elapsed < self.min_interval:
                    time.sleep(self.min_interval - elapsed)
                self._last_request = time.time()
            finally:
                self._waiting = max(0, self._waiting - 1)

    def geocode(self, query: str, user_id: str | None = None) -> dict:
        if not query or not query.strip():
            raise GeocoderError(400, "BAD_REQUEST", "Le paramètre de recherche q est requis")
        if user_id:
            self._check_user_limit(str(user_id))

        trimmed = query.strip()
        cache_key = " ".join(trimmed.lower().split())
        with self._lock:
            cached = self._cache.get(cache_key)
            if cached and time.time() - cached[0] < self._cache_ttl:
                return cached[1]

        self._throttle()
        base = self.url if self.url.endswith("/search") else f"{self.url}/search"
        try:
            response = requests.get(
                base,
                params={
                    "format": "json",
                    "countrycodes": "dz",
                    "limit": 5,
                    "addressdetails": 1,
                    "q": trimmed,
                },
                headers={"User-Agent": self.user_agent, "Accept": "application/json"},
                timeout=5,
            )
        except requests.RequestException as exc:
            logger.warning("Nominatim indisponible: %s", exc)
            raise GeocoderError(
                503, "GEOCODER_UNAVAILABLE", "Service de géocodage temporairement indisponible"
            ) from exc

        if response.status_code >= 400:
            raise GeocoderError(
                503, "GEOCODER_UNAVAILABLE", "Service de géocodage temporairement indisponible"
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise GeocoderError(
                503, "GEOCODER_UNAVAILABLE", "Service de géocodage temporairement indisponible"
            ) from exc

        if not isinstance(data, list) or not data:
            raise GeocoderError(404, "ADDRESS_NOT_FOUND", "Adresse introuvable.")

        first = data[0]
        try:
            lat = float(first["lat"])
            lon = float(first["lon"])
        except (KeyError, TypeError, ValueError) as exc:
            raise GeocoderError(
                404, "ADDRESS_NOT_FOUND", "Coordonnées GPS introuvables pour cette adresse."
            ) from exc

        address = first.get("address") or {}
        result = {
            "lat": lat,
            "lng": lon,
            "latitude": lat,
            "longitude": lon,
            "displayName": first.get("display_name") or trimmed,
            "city": address.get("city")
            or address.get("town")
            or address.get("village")
            or address.get("municipality")
            or address.get("suburb"),
            "wilaya": address.get("state") or address.get("province") or address.get("county"),
        }

        with self._lock:
            if len(self._cache) >= 300:
                self._cache.pop(next(iter(self._cache)), None)
            self._cache[cache_key] = (time.time(), result)
        return result

    def reverse(self, lat: float, lng: float, user_id: str | None = None) -> dict:
        """Géocodage inverse : coordonnées GPS -> adresse affichable.

        Utilisé quand le commerçant clique directement sur la carte pour
        positionner sa boutique : on renvoie l'adresse du point cliqué
        (même forme de réponse que :meth:`geocode`).
        """
        try:
            lat_value = float(lat)
            lng_value = float(lng)
        except (TypeError, ValueError) as exc:
            raise GeocoderError(400, "BAD_REQUEST", "Coordonnées GPS invalides.") from exc
        if not (-90 <= lat_value <= 90) or not (-180 <= lng_value <= 180):
            raise GeocoderError(400, "BAD_REQUEST", "Coordonnées GPS invalides.")
        if user_id:
            self._check_user_limit(str(user_id))

        cache_key = f"reverse:{lat_value:.5f},{lng_value:.5f}"
        with self._lock:
            cached = self._cache.get(cache_key)
            if cached and time.time() - cached[0] < self._cache_ttl:
                return cached[1]

        self._throttle()
        if self.url.endswith("/search"):
            base = f"{self.url[: -len('/search')]}/reverse"
        elif self.url.endswith("/reverse"):
            base = self.url
        else:
            base = f"{self.url}/reverse"
        try:
            response = requests.get(
                base,
                params={
                    "format": "json",
                    "countrycodes": "dz",
                    "lat": lat_value,
                    "lon": lng_value,
                    "zoom": 18,
                    "addressdetails": 1,
                },
                headers={"User-Agent": self.user_agent, "Accept": "application/json"},
                timeout=5,
            )
        except requests.RequestException as exc:
            logger.warning("Nominatim reverse indisponible: %s", exc)
            raise GeocoderError(
                503, "GEOCODER_UNAVAILABLE", "Service de géocodage temporairement indisponible"
            ) from exc

        if response.status_code >= 400:
            raise GeocoderError(
                503, "GEOCODER_UNAVAILABLE", "Service de géocodage temporairement indisponible"
            )

        try:
            data = response.json()
        except ValueError as exc:
            raise GeocoderError(
                503, "GEOCODER_UNAVAILABLE", "Service de géocodage temporairement indisponible"
            ) from exc

        # Nominatim répond HTTP 200 avec {"error": "Unable to geocode"} quand
        # aucun lieu ne correspond au point (mer, zone sans adresse...).
        if not isinstance(data, dict) or data.get("error") or not data.get("display_name"):
            raise GeocoderError(404, "ADDRESS_NOT_FOUND", "Adresse introuvable pour ce point.")

        address = data.get("address") or {}
        city = (
            address.get("city")
            or address.get("town")
            or address.get("village")
            or address.get("municipality")
        )
        wilaya = address.get("state") or address.get("province") or address.get("county")
        # Adresse affichable courte (« Rue X, Quartier, Ville, Wilaya »)
        # plutôt que le display_name Nominatim complet (long, multilingue),
        # puisque le commerçant la voit dans son champ adresse.
        road = address.get("road") or address.get("pedestrian") or address.get("footway")
        street = " ".join(
            part for part in [address.get("house_number"), road] if part
        ).strip()
        parts: list[str] = []
        for part in [
            street,
            address.get("suburb"),
            address.get("neighbourhood"),
            address.get("quarter"),
            city,
            wilaya,
        ]:
            if part and part not in parts:
                parts.append(part)
        display_name = ", ".join(parts) or data.get("display_name")
        result = {
            "lat": lat_value,
            "lng": lng_value,
            "latitude": lat_value,
            "longitude": lng_value,
            "displayName": display_name,
            "city": city or address.get("suburb"),
            "wilaya": wilaya,
        }

        with self._lock:
            if len(self._cache) >= 300:
                self._cache.pop(next(iter(self._cache)), None)
            self._cache[cache_key] = (time.time(), result)
        return result


geocoder = GeocoderService()
