# Intégration MS3 ↔ MS2 — confirmations du 8 décembre 2026

> Changements demandés et validés avec l'équipe MS3 (Réservations) :
> 1. `GET /internal/offers/{id}` (snapshot utilisé à la création d'une réservation) ;
> 2. `shopId` ajouté au payload `offer.expired` ;
> 3. publication de `offer.hidden` et `offer.rejected` lors des transitions correspondantes.
>
> Le service Node `services/ms2-catalogue/`, le frontend et les autres
> microservices n'ont pas été modifiés.

---

## 1. `GET /internal/offers/{id}`

- **Auth** : `X-Internal-Api-Key` (même garde que `reserve` / `release` / `pickup`).
- **Route** : `/internal/offers/{id}` (slash final optionnel), déclarée après les
  trois routes d'action pour ne jamais les masquer.
- **404** : `{"error": {"code": "NOT_FOUND", "message": "Offer not found."}}`
  uniquement si l'offre n'existe pas. Une offre non publique (`DRAFT`,
  `PENDING_VERIFICATION`, `HIDDEN`, `EXPIRED`, `SOLD_OUT`, `WITHDRAWN`, ...)
  reste lisible : c'est MS3 qui décide, à partir de `status` et des dates.
- **Enveloppe** : `{"data": { ... }}` (MS3 lit déjà `resp.data?.data ?? resp.data`).

### Champs retournés

| Champ | Type | Rôle pour MS3 |
|---|---|---|
| `id`, `offerId` | uuid | identifiant (les deux alias sont fournis) |
| `shopId` | uuid | corrélation boutique / logs |
| `merchantId` | uuid | corrélation marchand |
| `status` | enum | `ACTIVE`, `SOLD_OUT`, `EXPIRED`, ... |
| `expiresAt` | ISO-8601 UTC (`...Z`) | fin de la fenêtre de retrait |
| `publishedAt` | ISO-8601 UTC ou `null` | date de publication |
| `createdAt` | ISO-8601 UTC | fallback si `publishedAt` est nul |
| `quantityAvailable` | entier | stock encore en vente |
| `reservedQuantity` | entier | unités encore détenues par des réservations ouvertes |
| `quantityInitial` | entier | stock de référence (ajustements inclus) |
| `productExpiryDate`, `sameDayExpiry`, `productType` | — | contrôles de fraîcheur |
| `originalPrice`, `discountedPrice`, `discountPercent` | nombres JS | prix prioritaire côté MS3 |
| `datePhotoUrl`, `rejectionReason`, `updatedAt`, `expiredAt` | — | contexte |

`reservedQuantity` est calculé depuis le journal de stock :

```text
max(0, Σ RESERVE - Σ RELEASE - Σ PICKUP)   pour cette offre
```

Une réservation libérée (`RELEASE`) ou retirée (`PICKUP`) ne compte donc plus
comme encore réservée. Le résultat est borné à zéro pour ne jamais exposer une
quantité négative même si l'historique est incohérent.

### Exemple

```http
GET /internal/offers/0f3b3633-352e-4272-a83a-54e90ee8d280
X-Internal-Api-Key: <secret>
```

```json
{
  "data": {
    "id": "0f3b3633-352e-4272-a83a-54e90ee8d280",
    "offerId": "0f3b3633-352e-4272-a83a-54e90ee8d280",
    "merchantId": "11111111-1111-4111-8111-111111111111",
    "shopId": "22222222-2222-4222-8222-222222222222",
    "categoryId": "…",
    "name": "Panier surprise",
    "status": "ACTIVE",
    "expiresAt": "2026-12-09T18:00:00.000Z",
    "publishedAt": "2026-12-08T09:12:33.412Z",
    "createdAt": "2026-12-08T09:10:00.000Z",
    "quantityAvailable": 5,
    "quantityInitial": 10,
    "reservedQuantity": 2,
    "originalPrice": 1000,
    "discountedPrice": 500,
    "discountPercent": 50
  }
}
```

---

## 2. `offer.expired` — ajout de `shopId`

Payload publié par le cron (`catalogue/expiration.py`) **et** par le consumer
de vérification lorsqu'une offre expire pendant `PENDING_VERIFICATION` :

```json
{
  "offerId": "uuid",
  "merchantId": "uuid",
  "shopId": "uuid"
}
```

MS3 annule alors uniquement les réservations `PENDING`
(`reason = OFFER_EXPIRED`) ; les `ACCEPTED` suivent leur fenêtre de retrait.

---

## 3. `offer.hidden` et `offer.rejected`

Nouveaux événements publiés par MS2, avec le même triplet
`offerId` / `merchantId` / `shopId`.

### `offer.hidden`

Déclenché par `merchant.suspended` pour chaque offre réellement passée de
`ACTIVE` ou `PENDING_VERIFICATION` à `HIDDEN`. Publication **après** le commit
de la transaction et **une seule fois** : une redélivrance du message ne trouve
plus d'offre éligible et ne publie rien.

### `offer.rejected`

Déclenché pour chaque transition réelle
`PENDING_VERIFICATION → REJECTED`, dans les trois cas du consumer MS4 :

- `offer.date_verified.rejected` ;
- `offer.date_verified` avec `verified: false` ;
- date OCR d'un produit `PACKAGED` absente ou différente de `productExpiryDate`.

L'update corrélé (`status = PENDING_VERIFICATION` **et**
`verification_event_id` attendu) sert de garde d'idempotence : les messages
périmés ne publient aucun événement.

MS3 annule dans les deux cas les réservations `PENDING` **et** `ACCEPTED`, puis
appelle `POST /internal/offers/{id}/release` pour restaurer le stock.

### Règle commune : première annulation gagne

`merchant.suspended` et `offer.hidden` peuvent viser la même réservation.
L'annulation est **idempotente et first-writer-wins** : la raison enregistrée
est celle du premier événement déclencheur (`MERCHANT_SUSPENDED` ou
`OFFER_WITHDRAWN`) ; les événements suivants ne modifient ni le statut ni la
raison et ne rappellent pas `/release`. Les deux valeurs sont valides. Un
reporting nécessitant une cause canonique doit la dériver à la lecture, avec
priorité à `MERCHANT_SUSPENDED`, sans réécrire l'historique.

---

## 4. Vérification

```powershell
Set-Location "C:\Users\Informatics\Dev\FORSA\services\ms2-catalogue-django"
.\.venv\Scripts\python.exe manage.py check
.\.venv\Scripts\python.exe manage.py makemigrations --check --dry-run
.\.venv\Scripts\python.exe manage.py test
```

Résultat obtenu le 8 décembre 2026 : `System check identified no issues`,
`No changes detected`, **254 tests, 0 échec, 0 erreur**.

Tests dédiés :
- `tests/test_internal_offer_detail.py` (auth, 404, contrat, offres non
  publiques, `reservedQuantity`, non-régression des routes d'action) ;
- `tests/test_ms3_integration_events.py` (`offer.hidden`, `offer.rejected`,
  `shopId` dans `offer.expired`, idempotence) ;
- `tests/test_expiration.py` et `tests/test_rabbitmq_consumers.py` mis à jour
  pour les nouveaux payloads.
