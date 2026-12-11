# Phase 3.3 — Endpoints DRF Catalogue & Merchant (MS2)

> Périmètre strict : endpoints REST publics et marchands (catégories, catalogue public,
> détail offre, CRUD offre, cycle de vie `submit`/`withdraw`, ajustement de stock marchand,
> upload/compression photos, `/media`, tableau de bord marchand).
> Les routes internes `/internal/...` (Phase 3.4), RabbitMQ `pika` + job d'expiration (Phase 3.5),
> vérification JWT RS256 MS1 (Phase 3.6) et Consul/Traefik (Phase 3.7) restent hors périmètre.
> Le service Node (`services/ms2-catalogue/`), le frontend et les autres microservices n'ont pas été modifiés.

---

## 1. Résultat de la phase

| Vérification | Résultat |
|---|---|
| Endpoints Phase 3.3 exposés | 11 routes HTTP (`10` API + `/media/<path>`) conformes à Express et `openapi.yaml` |
| Contrôles Django (`manage.py check`) | `System check identified no issues (0 silenced).` |
| Migrations (`makemigrations --check --dry-run`) | `No changes detected` |
| Suite complète de tests (`manage.py test`) | **172 tests, 0 échec, 0 erreur** (54 Phase 3.1 + 30 Phase 3.2 + 88 Phase 3.3) |

---

## 2. Architecture DRF et fichiers créés ou modifiés

### Couche transversale (`common/` & `config/`)

| Fichier | Rôle |
|---|---|
| `common/fields.py` | Ajout de `TimestampField.get_prep_value()` pour convertir proprement les `datetime` conscients UTC en `datetime` naïfs UTC compatibles avec `timestamp(3)` PostgreSQL. |
| `common/values.py` | `js_number()` (formatage numérique JavaScript), `iso_z()` (horodatage ISO 8601 UTC millisecondes + `Z`), `parse_js_number()` et `calc_discount()` (arrondi `.5` vers le haut comme `Math.round`). |
| `common/algiers.py` | Helpers `Africa/Algiers` (`algiers_calendar_date`, `is_same_day_in_algiers`) pour la règle métier `sameDayExpiry`. |
| `common/validation.py` | `flatten_errors()` et `raise_validation_error()` : convertit `serializer.errors` vers l'enveloppe exacte de Zod (`{"details": {"issues": {"formErrors": [...], "fieldErrors": {...}}}}`). |
| `common/auth.py` | Interface `MS1Claims`, `require_authentication`, `require_merchant_read` (reproduit `requireRole('MERCHANT')`), `require_merchant_write` (reproduit `merchantGuard` : rôle `MERCHANT`, `emailVerified`, `merchantStatus == 'APPROVED'`). |
| `common/events.py` | `build_event()` et `publish_event()` : format `DomainEvent` identique à Node ; transport en mémoire journalisé jusqu'à la Phase 3.5. |
| `common/drf.py` | `EnvelopeAPIView` : préserve `500 {"error": {"code": "INTERNAL_ERROR", "message": "Internal server error"}}` sur exception non gérée. |
| `common/views.py` | Ajout de `media()` (sert `MEDIA_ROOT` sous `/media/<path>` avec en-tête `Cross-Origin-Resource-Policy: cross-origin`). |
| `config/settings.py` | Activation de `MultiPartParser`, configuration `MEDIA_URL`, `MEDIA_ROOT`, `MAX_FILE_SIZE_MB`, `MEDIA_BASE_URL`, `DATA_UPLOAD_MAX_MEMORY_SIZE = 10 MB`. |
| `config/urls.py` | Montage de `catalogue.urls` et de `/media/(?P<path>.*)` avant le catch-all 404. |
| `requirements.txt` | Ajout de `Pillow>=11.0,<13.0` (remplacement de `sharp`). |

### Domaine Catalogue (`catalogue/`)

| Fichier | Rôle |
|---|---|
| `catalogue/urls.py` | Routage sans slash final obligatoire (`re_path(..., r".../?$")`). `/api/offers/mine` déclaré avant `/api/offers/(?P<offer_id>[^/]+)` pour éviter la capture comme identifiant d'offre. |
| `catalogue/views.py` | `APIView` minces (`CategoryListView`, `OfferListCreateView`, `MyOffersView`, `OfferDetailView`, `SubmitOfferView`, `WithdrawOfferView`, `StockAdjustmentView`, `OfferPhotosView`, `DatePhotoView`, `MerchantDashboardView`). |
| `catalogue/serializers.py` | Validation stricte d'entrée (`StrictCharField`, `StrictUUIDField`, `StrictDateTimeField`, `StrictBooleanField`, `StrictNumberField`, `StrictChoiceField`) pour reproduire Zod sans coercition silencieuse de DRF. |
| `catalogue/presenters.py` | `category_to_dict()`, `photo_to_dict()`, `offer_to_dict()` : format camelCase strict attendu par le frontend et `openapi.yaml`. |
| `catalogue/search.py` | `parse_search_params()`, `visible_offers()`, `haversine_km()`, `distance_ordered_offers()` : visibilité publique, filtres texte/catégorie/type/prix/remise, tri et filtrage géolocalisé. |
| `catalogue/services.py` | Logique métier : `create_offer`, `get_editable_offer`, `update_offer`, `submit_offer`, `withdraw_offer`, `delete_offer`, `adjust_stock` (`select_for_update()`), `merchant_dashboard`. |
| `catalogue/uploads.py` | `add_offer_photos` et `set_date_photo` : vérification MIME/taille, validation Pillow, redimensionnement max `1200px` sans agrandissement, ré-encodage JPEG qualité `85`, limite 5 photos verrouillée sous `FOR UPDATE`, nettoyage sur erreur. |

### Tests Phase 3.3 (`tests/` — 88 tests)

| Fichier | Tests | Couverture |
|---|---|---|
| `tests/api_helpers.py` | — | Helpers et fixtures UUID (`DEFAULT_MERCHANT_ID`, `DEFAULT_SHOP_ID`, `OTHER_SHOP_ID`, `OTHER_MERCHANT_ID`) alignés avec `StrictUUIDField`. |
| `tests/test_api_categories.py` | 7 | `GET /api/categories` (ordre, champs, icône null, non paginé, méthode 404). |
| `tests/test_api_offers_public.py` | 21 | `GET /api/offers` (visibilité, recherche insensible à la casse, filtres, Haversine/tri/rayon, pagination, formats numériques/ISO). |
| `tests/test_api_offer_detail.py` | 10 | `GET /api/offers/{id}` (`ACTIVE`/`SOLD_OUT` valides, 404 sur expiré/suspendu/statut non public/inconnu, tri `photos`). |
| `tests/test_api_offer_create.py` | 24 | `POST /api/offers` (`merchantGuard`, messages Zod exacts, prix, dates, règle `Africa/Algiers` `sameDayExpiry`, boutique/catégorie, statut `DRAFT`). |
| `tests/test_api_offers_mine.py` | 6 | `GET /api/offers/mine` (auth, `requireRole`, lecture autorisée sans approbation, tous statuts, tri `-created_at`, branche legacy, pagination). |
| `tests/test_api_offer_mutations.py` | 8 | `PATCH`, `DELETE`, `submit`, `withdraw` (gardes pré-validation, transitions `PENDING_VERIFICATION`/`ACTIVE`/`REJECTED`/`WITHDRAWN`, rollback sur échec broker, événements). |
| `tests/test_api_stock_and_dashboard.py` | 7 | `POST /stock-adjustment` et `GET /merchant/dashboard` (mouvements `ADJUSTMENT`, recalcul `quantity_initial`, `SOLD_OUT` ↔ `ACTIVE`, stats, `recentOffers`, `shops`). |
| `tests/test_api_uploads.py` | 5 | `POST /photos`, `POST /date-photo`, `GET /media/<path>` (Pillow RGBA→RGB, resize `<=1200px`, `sortOrder`, limite 5, cleanup en échec, `MEDIA_ROOT` temporaire, en-tête `CORP`). |

---

## 3. Comparaison de contrat avec Node (`services/ms2-catalogue`) et `openapi.yaml`

| Endpoint | Méthode | Code HTTP | Enveloppe & Statut | Parité |
|---|---|---|---|---|
| `/api/categories` | `GET` | `200` | `{"data": [...]}` (non paginé) | Conforme |
| `/api/offers` | `GET` | `200` / `400` | `{"data": [...], "pagination": {...}}` | Conforme |
| `/api/offers` | `POST` | `201` / `400` / `401` / `403` | `{"data": Offer}` / `{"error": ...}` | Conforme |
| `/api/offers/mine` | `GET` | `200` / `401` / `403` | `{"data": [...], "pagination": {...}}` | Conforme |
| `/api/offers/{id}` | `GET` | `200` / `404` | `{"data": Offer}` | Conforme |
| `/api/offers/{id}` | `PATCH` | `200` / `400` / `401` / `403` / `404` | `{"data": Offer}` | Conforme |
| `/api/offers/{id}` | `DELETE` | `204` / `400` / `401` / `403` / `404` / `409` | Corps vide (`204`) | Conforme |
| `/api/offers/{id}/submit` | `POST` | `200` / `400` / `401` / `403` / `404` / `500` | `{"data": Offer}` | Conforme |
| `/api/offers/{id}/withdraw` | `POST` | `200` / `400` / `401` / `403` / `404` / `409` | `{"data": Offer}` | Conforme |
| `/api/offers/{id}/stock-adjustment` | `POST` | `200` / `400` / `401` / `403` / `404` | `{"data": Offer}` | Conforme |
| `/api/offers/{id}/photos` | `POST` | `201` / `400` / `401` / `403` / `404` / `500` | `{"data": [{id, url, sortOrder}]}` | Conforme |
| `/api/offers/{id}/date-photo` | `POST` | `200` / `400` / `401` / `403` / `404` / `500` | `{"data": {"datePhotoUrl": ...}}` | Conforme |
| `/api/merchant/dashboard` | `GET` | `200` / `401` / `403` | `{"data": {stats, recentOffers, shops}}` | Conforme |
| `/media/{path}` | `GET` | `200` / `404` | Fichier + `Cross-Origin-Resource-Policy: cross-origin` | Conforme |

---

## 4. Corrections de parité appliquées et écarts documentés

### Corrections appliquées en Phase 3.3
1. **Fixtures UUID (`tests/api_helpers.py`, `test_api_offer_create.py`, `test_api_offer_detail.py`)** :
   les helpers utilisaient `"shop-1"` et `"merchant-1"`, rejetés par `StrictUUIDField` (`"Invalid uuid"`), et `test_same_day_expiry_accepts_same_day` pouvait franchir minuit en heure d'Alger après 23h00. Les validateurs n'ont pas été assouplis ; les fixtures ont été alignées sur des UUID réels et un midi fixe `Africa/Algiers`.
2. **Messages `requireRole('MERCHANT')` (`common/auth.py`)** :
   `require_merchant_read()` distingue désormais le mauvais rôle (`"Role '<role>' cannot access this resource."`) du `sub` vide (`"Access denied."`), à l'identique de `authorize.ts`.
3. **Suppression de la requête dupliquée sur `PATCH /api/offers/{id}` (`catalogue/views.py` + `catalogue/services.py`)** :
   extraction de `get_editable_offer()` afin de garder exactement une requête `SELECT` HTTP tout en conservant l'ordre d'erreurs Express (`404 -> 403 -> 400 statut -> 400 corps`).
4. **Isolation média des tests (`tests/test_api_uploads.py`)** :
   utilisation d'un dossier temporaire via `override_settings(MEDIA_ROOT=...)` pour ne jamais polluer le dépôt, et séparation de `MediaServeTests(SimpleTestCase)` (sans base de données) car la fermeture d'un `FileResponse` en test déclenche `request_finished`.

### Écarts mineurs / limites assumés (hors phases ultérieures)
- **`GET /api/offers?available=...`** : accepté et ignoré comme dans le contrôleur Node (la visibilité publique filtre déjà `quantity_available > 0`).
- **`POST /api/offers/{id}/date-photo` sur octets corrompus** : Node passait par Sharp sans `try/catch` interne et renvoyait `500`, alors que Django renvoie `400 "Uploaded file is not a valid image."` (cohérent avec `/photos` et les tests attendus).
- **Erreurs MIME/taille upload (`500`)** : le statut `500 INTERNAL_ERROR` (comportement Multer dans Node) est conservé avec un message explicite sur MIME invalide.
- **Coutures inter-phases** : authentification JWT RS256 réelle reportée à la **Phase 3.6** ; transport RabbitMQ `pika` reporté à la **Phase 3.5** (`publish_event` journalise en mémoire) ; routes `/internal/...` reportées à la **Phase 3.4**.

---

## 5. Questions probables du professeur (et réponses courtes)

1. **Pourquoi utiliser `APIView` + fonctions de service plutôt qu'un `ModelViewSet` DRF ?**
   Nos routes mélangent des actions métier spécifiques (`/submit`, `/withdraw`, `/stock-adjustment`, `/photos`, `/date-photo`, `/mine`), des gardes d'autorisation avant validation et des enveloppes JSON camelCase exactes. Des `APIView` minces adossées à `catalogue/services.py` séparent le transport HTTP des règles métier et rendent l'ordre des statuts HTTP explicite.

2. **Pourquoi avoir écrit des champs de sérialiseur stricts (`StrictNumberField`, `StrictBooleanField`, `StrictUUIDField`) ?**
   Par défaut, DRF convertit `"400"` en nombre ou `"false"` en booléen, alors que le validateur Zod du service Node rejetait ces types. Les champs stricts empêchent toute coercition silencieuse et formatent les erreurs via `common/validation.py` dans le format `{issues: {formErrors, fieldErrors}}` déjà attendu par le frontend.

3. **Pourquoi ne pas utiliser `ModelSerializer` pour formater les réponses JSON ?**
   Parce que `ModelSerializer` en snake_case ou par défaut renvoie les `Decimal` en chaînes (`"250.00"`), les dates avec `+00:00` et expose parfois trop de champs. Les fonctions de `catalogue/presenters.py` garantissent les noms camelCase exacts, les nombres JS (`js_number`) et les dates `...Z` (`iso_z`).

4. **Comment la règle de péremption « même jour » (`sameDayExpiry`) gère-t-elle le fuseau horaire ?**
   Les instants sont stockés en UTC en base (`timestamp(3)`), mais convertis en heure locale `Africa/Algiers` (`common/algiers.py`) avant comparaison des dates calendaires. Ainsi, une heure proche de minuit UTC+1 reste évaluée selon la journée algérienne.

5. **Comment gérez-vous la concurrence lors d'un ajustement de stock ou d'un ajout de photos ?**
   Dans `adjust_stock` et `add_offer_photos`, la ligne d'offre est verrouillée en base dans une transaction (`with transaction.atomic(): Offer.objects.select_for_update()...`), exactement comme `SELECT ... FOR UPDATE` sous Prisma. Cela évite les conditions de concurrence sur `quantity_initial` et sur le plafond de 5 photos.

6. **Que garantissez-vous en cas d'échec lors du `submit` d'une offre ou d'un upload de photo ?**
   Si `publish_event("offer.needs_verification")` échoue (`False`), `submit_offer` restaure l'offre à son statut initial (`DRAFT` ou `REJECTED`), efface `verification_event_id` et renvoie `500`. En upload, toute erreur DB (`404`, `403`, statut ou limite de 5 dépassée) supprime les fichiers compressés déjà écrits sur disque.

7. **Pourquoi `merchantId` et `sub` cohabitent-ils dans les requêtes sur `/api/offers/mine` et `/dashboard` ?**
   Selon le contrat MS1 actuel, `offers.merchant_id` stocke l'ID utilisateur (`claims.sub`). Une branche de compatibilité (`Q(merchant_id=claims.shop_id, shop_id=claims.shop_id)`) est maintenue uniquement en lecture pour les anciennes lignes historiques.
