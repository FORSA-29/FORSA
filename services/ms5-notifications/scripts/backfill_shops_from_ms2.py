"""Backfill des boutiques MS5 depuis le catalogue MS2 (usage déploiement, une seule fois).

MS5 ne connaît les boutiques que via l'événement ``shop.created``. Une boutique
créée avant le premier déploiement de MS5 n'a donc jamais été synchronisée et
ses notifications commerçant sont ignorées (« Boutique introuvable »).

Ce script lit les offres MS2 (shopId + merchantId + nom de boutique), puis
publie un ``shop.created`` par boutique distincte sur RabbitMQ. L'événement est
déterministe (même eventId à chaque exécution) et l'ingestion MS5 est en
``update_or_create`` : le script est rejouable sans doublon.

Usage :
    RABBITMQ_URL=amqp://... MS2_BASE_URL=http://localhost:3002 \
        python scripts/backfill_shops_from_ms2.py [--dry-run]
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import uuid
from datetime import datetime, timezone

import pika
import requests

# Namespace fixe pour des eventId déterministes (rejouable sans doublon).
BACKFILL_NAMESPACE = uuid.UUID("9b1c2d3e-4f50-4a6b-8c7d-1e2f30415263")


def fetch_shops(ms2_base: str) -> dict[str, dict]:
    shops: dict[str, dict] = {}
    seen_offer_ids: set[str] = set()
    page = 1
    while page <= 50:
        resp = requests.get(
            f"{ms2_base}/api/offers", params={"limit": 100, "page": page}, timeout=30
        )
        resp.raise_for_status()
        body = resp.json()
        offers = body.get("data") or body.get("offers") or []
        if not offers:
            break
        new_offers = 0
        for offer in offers:
            offer_id = offer.get("id")
            if offer_id in seen_offer_ids:
                continue
            seen_offer_ids.add(offer_id)
            new_offers += 1
            shop_id = offer.get("shopId")
            merchant_id = offer.get("merchantId")
            if not shop_id or not merchant_id:
                continue
            shop = offer.get("shop") if isinstance(offer.get("shop"), dict) else {}
            name = shop.get("name") or offer.get("shopName") or "Boutique"
            shops.setdefault(shop_id, {"shopId": shop_id, "userId": merchant_id, "name": name})
        if new_offers == 0 or len(offers) < 100:
            break
        page += 1
    return shops


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dry-run", action="store_true", help="Affiche les boutiques sans publier.")
    args = parser.parse_args()

    ms2_base = (os.environ.get("MS2_BASE_URL") or "http://localhost:3002").rstrip("/")
    rabbitmq_url = os.environ.get("RABBITMQ_URL") or ""
    if not rabbitmq_url and not args.dry_run:
        print("RABBITMQ_URL est obligatoire (sauf en --dry-run).", file=sys.stderr)
        return 2

    shops = fetch_shops(ms2_base)
    print(f"{len(shops)} boutique(s) distincte(s) trouvée(s) dans MS2 ({ms2_base}).")
    for shop_id, shop in sorted(shops.items()):
        print(f"  - {shop_id}  userId={shop['userId']}  name={shop['name']!r}")

    if args.dry_run:
        print("Dry-run : aucun événement publié.")
        return 0

    conn = pika.BlockingConnection(pika.URLParameters(rabbitmq_url))
    channel = conn.channel()
    published = 0
    for shop in shops.values():
        envelope = {
            "eventId": str(uuid.uuid5(BACKFILL_NAMESPACE, f"shop.created:{shop['shopId']}")),
            "type": "shop.created",
            "occurredAt": datetime.now(timezone.utc).isoformat(),
            "payload": {
                "shopId": shop["shopId"],
                "userId": shop["userId"],
                "merchantId": shop["userId"],
                "name": shop["name"],
            },
        }
        channel.basic_publish(
            exchange=os.environ.get("RABBITMQ_EXCHANGE") or "forsa.events",
            routing_key="shop.created",
            body=json.dumps(envelope).encode("utf-8"),
            properties=pika.BasicProperties(delivery_mode=2, content_type="application/json"),
        )
        published += 1
    conn.close()
    print(f"{published} événement(s) shop.created publié(s).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
