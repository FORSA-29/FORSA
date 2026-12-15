"""Géolocalisation approximative par adresse IP (repli navigateur).

Pourquoi côté serveur : le navigateur ne peut pas toujours obtenir la
position (permission refusée pour le site, PC sans GPS qui expire). Le
frontend retombe alors sur une position déduite de l'adresse IP publique
(précision ville, jamais présentée comme un GPS). Faire la requête depuis
MS1 évite les blocages CORS/adblock qui peuvent frapper les fournisseurs
appelés directement par le navigateur ; le frontend garde ces fournisseurs
en secours si MS1 est injoignable.

Limites assumées (démo/dev local) :
- derrière le proxy Vite ou Docker, l'IP « vue » peut être celle du réseau
  local (boucle privée) : on géolocalise alors l'IP publique de sortie du
  serveur, qui est celle de la même box que l'utilisateur en local ;
- en production derrière Traefik, X-Forwarded-For fournit l'IP réelle du
  client ;
- résultat mis en cache 1 h par IP pour limiter la sollicitation des
  fournisseurs gratuits.
"""
from __future__ import annotations

import concurrent.futures
import ipaddress
import logging
import math
import threading
import time

import requests

logger = logging.getLogger(__name__)

_CACHE_TTL = 3600
_cache: dict[str, tuple[float, dict]] = {}
_lock = threading.Lock()


def client_ip_from_request(request) -> str | None:
    """IP publique du client, ou None si inconnue/privée (cas du dev local)."""
    forwarded = str(request.headers.get("X-Forwarded-For") or "").split(",")[0].strip()
    raw = forwarded or str(request.headers.get("X-Real-IP") or "").strip()
    remote = str(getattr(request, "META", {}).get("REMOTE_ADDR") or "").strip()
    for candidate in (raw, remote):
        if not candidate:
            continue
        try:
            address = ipaddress.ip_address(candidate)
        except ValueError:
            continue
        if address.is_private or address.is_loopback or address.is_reserved or address.is_unspecified:
            continue
        return candidate
    return None


def _valid(lat: float, lng: float) -> bool:
    return (
        -90 <= lat <= 90
        and -180 <= lng <= 180
        and not (lat == 0 and lng == 0)
    )


def _result(lat: float, lng: float, city: str | None) -> dict | None:
    if not _valid(lat, lng):
        return None
    return {
        "lat": lat,
        "lng": lng,
        "city": city or None,
        "source": "ip",
        "approximate": True,
    }


def _from_ipwho(ip: str | None) -> dict | None:
    url = f"https://ipwho.is/{ip}" if ip else "https://ipwho.is/"
    data = requests.get(url, timeout=4, headers={"Accept": "application/json"}).json()
    if data.get("success") is False:
        return None
    return _result(float(data["latitude"]), float(data["longitude"]), data.get("city"))


def _from_ipapi(ip: str | None) -> dict | None:
    url = f"https://ipapi.co/{ip}/json/" if ip else "https://ipapi.co/json/"
    data = requests.get(url, timeout=4, headers={"Accept": "application/json"}).json()
    if data.get("error"):
        return None
    return _result(float(data["latitude"]), float(data["longitude"]), data.get("city"))


def _from_geojs(ip: str | None) -> dict | None:
    url = f"https://get.geojs.io/v1/ip/geo/{ip}.json" if ip else "https://get.geojs.io/v1/ip/geo.json"
    data = requests.get(url, timeout=4, headers={"Accept": "application/json"}).json()
    return _result(float(data["latitude"]), float(data["longitude"]), data.get("city"))


def _from_ip_api(ip: str | None) -> dict | None:
    url = f"http://ip-api.com/json/{ip}" if ip else "http://ip-api.com/json/"
    data = requests.get(url, timeout=4, headers={"Accept": "application/json"}).json()
    if data.get("status") == "fail":
        return None
    return _result(float(data["lat"]), float(data["lon"]), data.get("city"))


def _median(values: list[float]) -> float:
    ordered = sorted(values)
    mid = len(ordered) // 2
    if len(ordered) % 2 == 0:
        return (ordered[mid - 1] + ordered[mid]) / 2
    return ordered[mid]


def _distance_m(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlmb = math.radians(lng2 - lng1)
    h = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlmb / 2) ** 2
    return 2 * 6371000 * math.asin(min(1.0, math.sqrt(h)))


def _consensus(results: list[dict]) -> dict:
    """Consensus médian des fournisseurs.

    Les bases IP gratuites se contredisent couramment de 10 à 30 km sur les
    IP algériennes : prendre le premier fournisseur qui répond peut donc
    renvoyer une commune complètement fausse (incident réel : Bougara,
    wilaya de Blida, pour un utilisateur à Alger). La médiane par axe
    neutralise un fournisseur aberrant ; la précision annoncée reflète la
    dispersion réelle des avis.
    """
    if len(results) == 1:
        return {**results[0], "accuracyMeters": 25000}
    lat = _median([r["lat"] for r in results])
    lng = _median([r["lng"] for r in results])
    closest = min(results, key=lambda r: _distance_m(lat, lng, r["lat"], r["lng"]))
    spread = max(_distance_m(lat, lng, r["lat"], r["lng"]) for r in results)
    accuracy = int(min(50000, max(5000, round(spread))))
    return _result(lat, lng, closest.get("city")) | {"accuracyMeters": accuracy}


def locate_ip(ip: str | None) -> dict | None:
    """Position approximative pour ``ip`` (ou pour le serveur si None)."""
    # Préfixe v2 : invalide les anciens résultats mono-fournisseur mis en cache.
    cache_key = f"v2:{ip or 'self'}"
    now = time.time()
    with _lock:
        cached = _cache.get(cache_key)
        if cached and now - cached[0] < _CACHE_TTL:
            return cached[1]

    providers = (_from_ipwho, _from_geojs, _from_ipapi, _from_ip_api)
    results: list[dict] = []
    errors: list[str] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(providers)) as pool:
        futures = {pool.submit(provider, ip): provider for provider in providers}
        for future in concurrent.futures.as_completed(futures, timeout=8):
            provider = futures[future]
            try:
                outcome = future.result()
            except Exception as exc:  # noqa: BLE001 - un fournisseur en panne n'empêche pas les autres
                errors.append(f"{provider.__name__}: {exc}")
                continue
            if outcome:
                results.append(outcome)

    if not results:
        logger.warning("Géolocalisation IP indisponible pour ip=%s (%s)", cache_key, "; ".join(errors))
        return None

    result = _consensus(results)

    with _lock:
        if len(_cache) >= 300:
            _cache.pop(next(iter(_cache)), None)
        _cache[cache_key] = (now, result)
    return result
