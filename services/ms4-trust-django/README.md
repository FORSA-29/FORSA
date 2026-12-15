# FORSA — MS4 Trust & Moderation (Django)

Backend du microservice **MS4 « Trust & modération »** réécrit en **Django**
(même méthode que MS2/MS3 Django du cours), en remplacement du service
Node/Express `services/ms4-trust`. Le contrat HTTP et les événements sont
**identiques** à l’ancien service Node : les frontends React et Django
fonctionnent sans changement.

## Rôle

- **Avis clients** (`/api/reviews`) : un client ayant **retiré** une commande
  (`reservation.picked_up` consommé depuis MS3) peut publier un avis par
  retrait ; l’agrégat boutique est recalculé et `shop.rating_updated` est
  publié pour MS2.
- **Signalements** (`/api/reports`) : un client ayant retiré une commande peut
  signaler une boutique (preuves JPG/PNG/WEBP ≤ 5 Mo validées par magic bytes).
  Au **5ᵉ signalement de clients distincts** encore ouverts, la boutique est
  suspendue automatiquement (`SYSTEM`, raison
  `THRESHOLD_EXCEEDED_5_REPORTS`) et `merchant.suspended` est publié.
- **Administration** (`/api/admin/**`, rôle `ADMIN` MS1 uniquement) : tableau de
  bord KPI, dossiers commerçants (approuver/rejeter, documents proxyfiés depuis
  MS1), offres et vérifications OCR de dates (approuver manuellement une date
  expirée est refusé en **409**), utilisateurs (suspendre/réactiver compte ou
  boutique), résolution des signalements, suppression d’avis, journal d’audit
  (`moderation_logs`).
- **OCR des dates de péremption** : consommation de `offer.needs_verification`
  (MS2), reconnaissance `pytesseract` (fra+eng, repli ara+eng) avec le même
  pipeline de variantes que le Node, extraction prioritaire des étiquettes
  BB/BBF/EXP/DLC sur les tampons de production, seuil de confiance
  `OCR_CONFIDENCE_THRESHOLD` (défaut 0.7) sinon `MANUAL_REVIEW`.
  Si Tesseract est indisponible, le service retombe en revue manuelle sans
  planter (parité Node).

## Architecture (calquée sur MS3 Django)

| Élément | Emplacement |
|---|---|
| App métier | `trust/` (MVT : `models.py`, `views.py`, `admin_views.py`, `urls.py`) |
| Modèles ORM | Tables Prisma inchangées : `verification_requests`, `reports`, `sanctions`, `moderation_logs`, `date_checks`, `reviews`, `eligible_reservations`, `shop_ratings`, `processed_events` (colonnes camelCase via `db_column`, enums PostgreSQL natifs) |
| Socle commun | `common/` (JWT RS256 vérifié MS1, erreurs `{"error":{code,message}}`, événements, health, Consul) |
| Messagerie | `messaging/` (pika, échange topic `forsa.events`, queues `q.ms4-trust.merchants` / `.ocr` / `.reservations`, retry ×3 puis DLQ, idempotence `processed_events`) |
| Configuration | `config/settings.py` (variables d’environnement uniquement) |

Événements **publiés** : `review.created`, `shop.rating_updated`,
`merchant.suspended`, `merchant.approved`, `merchant.rejected`,
`merchant.reactivated`, `user.suspended`, `user.reactivated`,
`offer.date_verified`, `offer.date_verified.rejected`, `offer.manual_review`.

Événements **consommés** : `merchant.submitted`, `shop.created`,
`shop.documents_uploaded`, `offer.needs_verification`, `reservation.created`,
`reservation.picked_up`, `reservation.cancelled`, `reservation.expired`,
`reservation.refused`.

## Démarrage local

```powershell
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy .env.example .env   # ajuster les valeurs (jamais committer .env)
.venv\Scripts\python manage.py migrate
.venv\Scripts\python manage.py runserver 0.0.0.0:3004
# Consommateurs (autre terminal) :
.venv\Scripts\python manage.py run_consumers
```

Sans Tesseract installé, l’API démarre normalement ; seules les vérifications
OCR partent en `MANUAL_REVIEW`.

## Tests

```powershell
.venv\Scripts\python manage.py test
```

## Docker (mono-PC)

```powershell
docker compose up -d --build
```

Fournit PostgreSQL (`forsa-ms4-postgres`, hôte **5437**), l’API
`forsa-ms4-trust` sur **3004** et les consommateurs `forsa-ms4-consumers`.
MS1/MS2 sont joints via `host.docker.internal` sur le même PC ; si MS4 est
déployé sur un PC dédié, pointer `MS1_BASE_URL`, `MS2_BASE_URL` et
`MS1_PUBLIC_KEY_URL` vers cette machine.

## Santé

`GET /health` → `{"status":"UP","service":"ms4-trust","rabbitmqConnected":bool,"timestamp":...}`
(format historique du service Node, conservé pour les sondes).
