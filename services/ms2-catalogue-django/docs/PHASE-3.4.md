# Phase 3.4 — Opérations internes de stock & Idempotence (MS2)

> Périmètre strict : endpoints internes appelés par MS3 (`reserve`, `release`,
> `pickup`), authentification par clé partagée (`X-Internal-Api-Key`),
> verrouillage transactionnel et idempotence.
> RabbitMQ `pika` (Phase 3.5), JWT RS256 MS1 (Phase 3.6) et Consul/Traefik
> (Phase 3.7) restent hors périmètre. Le service Node (`services/ms2-catalogue/`),
> le frontend et les autres microservices n'ont pas été modifiés.

---

## 1. Résultat de la phase

| Vérification | Résultat |
|---|---|
| Endpoints internes exposés | 4 / 4 (`GET` détail, `reserve`, `release`, `pickup`) |
| Protection `X-Internal-Api-Key` | Comparaison en temps constant (`hmac.compare_digest`) |
| Contrôles Django (`manage.py check`) | `System check identified no issues (0 silenced).` |
| Migrations (`makemigrations --check --dry-run`) | `No changes detected` |
| Suite complète de tests (`manage.py test`) | **254 tests, 0 échec, 0 erreur** (dont 15 tests Phase 3.4 incluant concurrence multi-threads réelle sur PostgreSQL, et les tests d'intégration MS3) |

---

## 2. Contrats des endpoints internes

Tous les endpoints sont préfixés par `/internal` (avec slash final optionnel),
protégés par l'en-tête `X-Internal-Api-Key`, et **ne doivent jamais être
exposés via Traefik**.

### Corps de requête commun

```json
{
  "quantity": 2,
  "reservationId": "aaaaaaaa-aaaa-4aaa-8aaa-000000000001"
}
```

- `quantity` : entier strictement positif (`StrictNumberField(integer=True, positive=True)`).
- `reservationId` : UUID (`StrictUUIDField()`).
- Erreur de validation : `400 {"error": {"code": "BAD_REQUEST", "message": "Invalid request body", "details": {"issues": ...}}}` (message exact du `stockController.ts`).

### Réponses

| Endpoint | Succès (`200`) | Duplicat idempotent (`200`) | Erreurs métier |
|---|---|---|---|
| `POST /internal/offers/{id}/reserve` | `{"data": {"reserved": true, "idempotent": false}}` | `{"data": {"reserved": true, "idempotent": true}}` | `401` clé invalide/absente, `400` corps invalide, `404` offre absente, `409` conflit ID / statut non `ACTIVE` / date passée / boutique inactive / stock insuffisant |
| `POST /internal/offers/{id}/release` | `{"data": {"released": true, "idempotent": false}}` | `{"data": {"released": true, "idempotent": true}}` | `401`, `400` corps invalide ou aucune réservation correspondante, `404` offre absente, `409` déjà `PICKUP` / conflit ID / quantité > `quantity_initial` / mismatch offre ou quantité |
| `POST /internal/offers/{id}/pickup` | `{"data": {"pickedUp": true, "idempotent": false}}` | `{"data": {"pickedUp": true, "idempotent": true}}` | `401`, `400` corps invalide ou aucune réservation correspondante, `404` offre absente, `409` déjà `RELEASE` / conflit ID / mismatch offre ou quantité |

### `GET /internal/offers/{id}` (ajout demandé par MS3)

Snapshot lu par MS3 à la création d'une réservation. Même garde
`X-Internal-Api-Key`. Contrairement au détail public, il retourne aussi les
offres non publiques et expose `reservedQuantity` (unités encore détenues par
des réservations ouvertes). Contrat complet, exemple et sémantique des champs :
[`MS3-INTEGRATION.md`](MS3-INTEGRATION.md).

```json
{"data": {
  "offerId": "uuid", "shopId": "uuid", "status": "ACTIVE",
  "expiresAt": "2026-12-09T18:00:00.000Z",
  "publishedAt": "2026-12-08T09:12:33.412Z",
  "createdAt": "2026-12-08T09:10:00.000Z",
  "quantityAvailable": 5, "quantityInitial": 10, "reservedQuantity": 2
}}
```

---

## 3. Mécanisme d'authentification (`X-Internal-Api-Key`)

- Implémenté dans [`common/auth.py`](../common/auth.py) (`require_internal_key(request)`).
- La clé attendue est lue depuis `settings.INTERNAL_API_KEY` (variable d'environnement `INTERNAL_API_KEY`).
  - Quand `DEBUG = False` hors exécution des tests, Django lève `ImproperlyConfigured` au démarrage si `INTERNAL_API_KEY` est absent ou fait moins de 32 caractères (aligné sur `services/ms2-catalogue/src/config/env.ts`).
  - Si `settings.INTERNAL_API_KEY` est vide (ex. variable non renseignée en dev local), **toute requête est refusée** (`401`).
- Comparaison en temps constant via `hmac.compare_digest` sur des octets UTF-8 (équivalent Python de `crypto.timingSafeEqual` en Node.js), empêchant les attaques temporelles (timing attacks).
- Réponse uniforme sur absence ou erreur : `401 {"error": {"code": "UNAUTHORIZED", "message": "Missing or invalid internal API key."}}`.

---

## 4. Règles métier des opérations de stock

Implémentées dans [`inventory/services.py`](../inventory/services.py) :

1. **`reserve_stock`**:
   - Vérifie si un mouvement `RESERVE` existe déjà pour `reservationId` (idempotence / conflit).
   - Verrouille la ligne `Offer` (`select_for_update()`), vérifie `offer.status == 'ACTIVE'`, `expires_at > now`, `product_expiry_date > now`, `shop.status == 'ACTIVE'`.
   - Décrémente `quantity_available` de manière atomique et conditionnelle (`quantity_available >= quantity AND status = 'ACTIVE'`).
   - Enregistre un `StockMovement(movement_type='RESERVE', quantity=quantity)`.
   - Si `quantity_available` atteint `0`, passe l'offre à `SOLD_OUT` et émet l'événement `offer.sold_out` **uniquement après validation de la transaction** (via la couture `common.events.publish_event` ; transport RabbitMQ en Phase 3.5).

2. **`release_stock`**:
   - Vérifie d'abord l'existence d'un mouvement `RELEASE` (idempotence / conflit).
   - Interdit la libération si un mouvement `PICKUP` existe déjà pour la même `reservationId` (`409`, évite de remettre en vente un produit déjà retiré).
   - Vérifie l'existence du mouvement `RESERVE` initial (`400` sinon) et la concordance `(offer_id, quantity)` (`409` sinon).
   - Verrouille l'offre et ré-incrémente `quantity_available` sous contrainte SQL `quantity_available + quantity <= quantity_initial` (`409` en cas de dépassement).
   - Enregistre `StockMovement(movement_type='RELEASE', quantity=quantity)`.
   - Si l'offre était `SOLD_OUT`, réactive en `ACTIVE` **uniquement** si `expires_at > now`, `product_expiry_date > now`, `shop.status == 'ACTIVE'` et `quantity_available > 0`. Aucun événement n'est publié ici (parité Node).

3. **`record_pickup`**:
   - Interdit le retrait si un mouvement `RELEASE` existe déjà pour cette `reservationId` (`409`).
   - Vérifie l'idempotence d'un `PICKUP` existant (`200 idempotent: true` si identique, `409` si divergent).
   - Vérifie l'existence et la concordance du `RESERVE` initial (`400` / `409`).
   - Enregistre `StockMovement(movement_type='PICKUP', quantity=quantity)` et incrémente `shop_snapshots.sales_count` de **1** par retrait confirmé (exactement comme `sales_count: { increment: 1 }` dans `stockController.ts`), sans modifier `quantity_available` (déjà décrémenté à la réservation).

---

## 5. Idempotence, transactions et verrouillage

### Double défense contre les doublons et accès concurrents

1. **Verrouillage pessimiste (`transaction.atomic()` + `Offer.objects.select_for_update()`)** :
   - Sérialise deux réservations concurrentes sur des `reservationId` distincts afin qu'elles ne puissent jamais sur-vendre le stock (`quantity_available >= quantity` reste garanti).
   - Garantit la cohérence entre la mise à jour de `offers` et l'insertion dans `stock_movements` : en cas d'exception, toute la transaction est annulée (`rollback`).
2. **Contrainte unique PostgreSQL `(reservation_id, movement_type)`** (`stock_movements_reservation_id_movement_type_key`) :
   - Empêche physiquement la création de deux mouvements du même type (`RESERVE`, `RELEASE`, ou `PICKUP`) pour la même réservation, même en cas de requêtes strictement simultanées ayant toutes deux passé le premier `SELECT`.
   - En cas de course critique levant `IntegrityError` à l'insertion, le bloc `with transaction.atomic():` annule automatiquement la mise à jour de stock précédente, puis le bloc `except IntegrityError:` relit le mouvement validé : s'il correspond à `(offer_id, quantity)`, il renvoie `200 {"data": {<flag>: true, "idempotent": true}}` ; sinon `409 CONFLICT`.

---

## 6. Fichiers créés ou modifiés

| Fichier | Rôle |
|---|---|
| `config/settings.py` | Lecture et validation de `INTERNAL_API_KEY` (obligatoire et `>= 32` caractères hors debug/test). |
| `.env.example` | Documentation de `INTERNAL_API_KEY`. |
| `common/auth.py` | `require_internal_key()` utilisant `hmac.compare_digest`. |
| `common/validation.py` | Paramètre optionnel `message` dans `raise_validation_error()`. |
| `inventory/serializers.py` | `StockOperationSerializer` (`quantity`, `reservationId`). |
| `inventory/services.py` | `reserve_stock()`, `release_stock()`, `record_pickup()`. |
| `inventory/views.py` | `InternalReserveView`, `InternalReleaseView`, `InternalPickupView`, `InternalOfferDetailView`. |
| `inventory/urls.py` | Routes `/internal/offers/<id>/{reserve,release,pickup}` + `GET /internal/offers/<id>`. |
| `inventory/services.py` | `reserved_quantity_for_offer()` (agrégats RESERVE/RELEASE/PICKUP). |
| `catalogue/presenters.py` | `internal_offer_to_dict()` (contrat MS3). |
| `config/urls.py` | Montage de `inventory.urls` avant le catch-all 404. |
| `tests/test_internal_stock.py` | `15` tests (`13` `APITestCase` + `2` `APITransactionTestCase` multi-threads réels). |
| `tests/test_internal_offer_detail.py` | Tests du snapshot `GET /internal/offers/{id}` et de `reservedQuantity`. |
| `tests/test_ms3_integration_events.py` | Tests `offer.hidden`, `offer.rejected`, `shopId` dans `offer.expired`. |
| `docs/MS3-INTEGRATION.md` | Contrat confirmé avec l'équipe MS3. |
| `docs/PHASE-3.4.md` | Documentation technique et préparation de soutenance Phase 3.4. |

---

## 7. Comparaison Node vs Django & Écarts

- **Parité API** : chemins, codes HTTP (`200`, `400`, `401`, `404`, `409`, `500`), enveloppes `{data}` / `{error: {code, message, details?}}`, messages exacts, règles de transition (`SOLD_OUT ↔ ACTIVE`), compteur `sales_count += 1` et émission post-commit de `offer.sold_out` identiques à `services/ms2-catalogue/src/controllers/stockController.ts`.
- **Amélioration mineure / écart assumé** :
  - Lors d'un conflit concurrent `IntegrityError` sur `record_pickup`, Django vérifie aussi `movementMatches` (renvoyant `409` si l'offre ou la quantité diverge), alors que le `catch` de Node renvoyait `idempotent: true` sans re-vérifier `movementMatches` dans ce cas précis.
  - Le transport RabbitMQ réel (`offer.sold_out`) reste confié à Phase 3.5 (`common.events.publish_event` journalise en mémoire ; vérifié via mock en test).

---

## 8. Questions probables du professeur (et réponses courtes)

1. **Pourquoi protéger `/internal/...` avec `X-Internal-Api-Key` au lieu d'un JWT MS1 ?**
   Ces endpoints sont des appels synchrones serveur-à-serveur émis par MS3 (Reservations), pas par un utilisateur final. Ils ne doivent pas passer par le proxy public Traefik ; une clé secrète partagée vérifiée en temps constant suffit pour l'authentification inter-services sur le réseau interne.

2. **Pourquoi utiliser `hmac.compare_digest` plutôt qu'un simple `==` en Python ?**
   L'opérateur `==` s'arrête dès le premier octet différent, ce qui expose à une attaque temporelle permettant de deviner la clé caractère par caractère. `hmac.compare_digest` compare en temps constant, comme `crypto.timingSafeEqual` en Node.js.

3. **Comment garantissez-vous qu'une double requête MS3 (retry réseau) ne retire pas le stock deux fois ?**
   Par deux barrières : d'abord une lecture du mouvement `(reservation_id, movement_type)` dans la transaction ; ensuite l'index unique PostgreSQL `stock_movements_reservation_id_movement_type_key`. Si deux requêtes simultanées passent le `SELECT`, la seconde échoue avec `IntegrityError`, son `transaction.atomic()` annule son `UPDATE` sur `offers`, et elle renvoie proprement `idempotent: true` si les paramètres concordent.

4. **Pourquoi `reserve_stock` publie-t-il `offer.sold_out` *après* le bloc `with transaction.atomic():` ?**
   Si l'événement était publié à l'intérieur de la transaction et que celle-ci annulait ensuite (rollback), MS5 recevrait un faux événement de rupture de stock. Publier après le commit garantit que seuls les états persistés déclenchent des événements.

5. **Pourquoi `record_pickup` vérifie-t-il `RELEASE` et `release_stock` vérifie-t-il `PICKUP` ?**
   Ce sont des états terminaux mutuellement exclusifs pour une même réservation : si un client a annulé (`RELEASE`), il ne peut plus retirer le panier (`PICKUP`) ; inversement, s'il a déjà retiré le produit (`PICKUP`), libérer la réservation restaurerait du stock déjà vendu.

6. **Comment avez-vous testé la concurrence réelle si les `TestCase` Django tournent dans une transaction ?**
   Un `APITestCase` isole chaque test dans une transaction non commitée invisible pour d'autres threads. Les tests de concurrence héritent donc de `APITransactionTestCase` avec deux threads synchronisés par `threading.Barrier(2)` exécutant de vraies transactions PostgreSQL parallèles.
