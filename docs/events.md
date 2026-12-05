# FORSA (فرصة) — Catalogue Officiel des Événements RabbitMQ
**Version :** 1.0  
**Exchange :** `forsa.events` (Type : `topic`, Durable)  
**Convention de routage :** `<entité>.<action>` (ex: `user.registered`, `offer.published`)  
**Dead-Letter :** exchange `forsa.dlq.exchange` (fanout) → queue `forsa.dlq.queue`. Les consommateurs réessaient 3 fois puis `nack` sans requeue ; les publications MS4 réessaient 3 fois puis abandonnent avec log.

---

## 1. Structure de l'Enveloppe Standard
Tous les messages publiés sur `forsa.events` doivent impérativement respecter cette structure JSON :

```typescript
interface EventEnvelope<T> {
  eventId: string;       // UUID v4 unique pour garantir l'idempotence
  type: string;          // = routing key (ex: "reservation.created")
  occurredAt: string;    // Date ISO 8601 UTC (ex: "2026-11-20T17:30:00.000Z")
  payload: T;            // Données métier typées
  data: T;               // Alias de payload (dupliqué par le client @forsa/common)
}
```

---

## 2. Événements émis par MS1 (Accounts & Shops — Hambli Hiba)

### `user.registered`
* **Rôle :** Informe MS5 pour l'envoi de l'e-mail de confirmation et la mise à jour du carnet de contacts.
* **Consommateurs :** MS5 (Notifications)
* **Payload :**
```json
{
  "userId": "uuid",
  "email": "client@example.com",
  "fullName": "Karim Benali",
  "role": "CUSTOMER",
  "verificationToken": "token-hash-12345"
}
```

### `password.reset_requested`
* **Rôle :** Déclenche l'envoi de l'e-mail contenant le lien de réinitialisation sécurisé.
* **Consommateurs :** MS5 (Notifications)
* **Payload :**
```json
{
  "userId": "uuid",
  "email": "client@example.com",
  "resetToken": "token-reset-xyz",
  "expiresAt": "2026-11-20T18:00:00.000Z"
}
```

### `merchant.submitted`
* **Rôle :** Notifie MS4 qu'un nouveau commerçant a complété sa boutique et téléversé ses 3 justificatifs pour examen.
* **Consommateurs :** MS4 (Trust & Moderation)
* **Payload :**
```json
{
  "userId": "uuid",
  "shopId": "uuid",
  "shopName": "Boulangerie La Rose",
  "address": "12 Rue des Frères, Boumerdès",
  "latitude": 36.7588,
  "longitude": 3.4756,
  "documents": [
    { "type": "COMMERCIAL_REGISTER", "fileUrl": "/uploads/documents/doc1.pdf" },
    { "type": "TAX_ID", "fileUrl": "/uploads/documents/doc2.pdf" },
    { "type": "STOREFRONT", "fileUrl": "/uploads/documents/doc3.jpg" }
  ]
}
```

---

## 3. Événements émis par MS2 (Catalogue & Search — Mokrani May Lydia)

### `offer.needs_verification`
* **Rôle :** Envoie l'image de la date de péremption d'un produit emballé à MS4 pour analyse OCR.
* **Consommateurs :** MS4 (Trust & Moderation)
* **Payload :**
```json
{
  "offerId": "uuid",
  "shopId": "uuid",
  "title": "Lot de yaourts aux fruits",
  "typedExpiryDate": "2026-11-25",
  "photoUrl": "/uploads/offers/date-photo-789.jpg"
}
```

### `offer.published`
* **Rôle :** Notifie qu'une offre est désormais active et visible sur le catalogue public.
* **Consommateurs :** MS5 (Notifications)
* **Payload :**
```json
{
  "offerId": "uuid",
  "shopId": "uuid",
  "shopName": "Boulangerie La Rose",
  "title": "Panier viennoiseries du soir",
  "originalPrice": 1200,
  "discountedPrice": 450,
  "discountPercentage": 62,
  "quantityAvailable": 5,
  "pickupStart": "2026-11-20T18:00:00.000Z",
  "pickupEnd": "2026-11-20T19:30:00.000Z"
}
```

### `offer.expired`
* **Rôle :** Informe que l'offre a dépassé sa date/heure de validité et a été retirée du catalogue.
* **Consommateurs :** MS3 (annule réservations en attente), MS5 (Notifications)
* **Payload :**
```json
{
  "offerId": "uuid",
  "shopId": "uuid"
}
```

---

## 4. Événements émis par MS3 (Reservations — Rebahi Doua)

### `reservation.created`
* **Rôle :** Informe MS4 (pour l'éligibilité future d'avis/signalement) et MS5 (envoi e-mail de confirmation + notification commerçant).
* **Consommateurs :** MS4 (Trust), MS5 (Notifications)
* **Payload :**
```json
{
  "reservationId": "uuid",
  "customerId": "uuid",
  "customerEmail": "client@example.com",
  "customerName": "Karim Benali",
  "shopId": "uuid",
  "offerId": "uuid",
  "quantity": 2,
  "totalPrice": 900,
  "pickupCode": "FRS-8492",
  "pickupDeadline": "2026-11-20T20:00:00.000Z"
}
```

### `reservation.picked_up`
* **Rôle :** **Événement clé du cycle de vie** : confirme la transaction physique, débloque l'avis client, incrémente les ventes.
* **Consommateurs :** MS1 (comptage ventes shop), MS2 (statistiques dashboard), MS4 (déblocage avis), MS5 (notification client).
* **Payload :**
```json
{
  "reservationId": "uuid",
  "customerId": "uuid",
  "shopId": "uuid",
  "offerId": "uuid",
  "quantity": 2,
  "completedAt": "2026-11-20T18:45:00.000Z"
}
```

### `reservation.expired` / `reservation.cancelled`
* **Rôle :** Notifie l'annulation ou l'échéance non honorée (libère le stock et trace le no-show).
* **Consommateurs :** MS2 (remise en stock), MS5 (Notifications)
* **Payload :**
```json
{
  "reservationId": "uuid",
  "customerId": "uuid",
  "shopId": "uuid",
  "offerId": "uuid",
  "reason": "DEADLINE_PASSED"
}
```

---

## 5. Événements émis par MS4 (Trust & Moderation — Rafes Maroua)

> **Enveloppe et consommateurs.** Tous les événements ci-dessous sont publiés sur l'exchange topic `forsa.events` via `publishTrustEvent` : `type` = routing key, `eventId` UUID v4, `occurredAt` ISO 8601, `payload` (= `data`). MS4 ne déclare pas la liste de ses consommateurs dans son code : les consommateurs indiqués reprennent les contrats existants, les autres restent à confirmer avec les équipes MS1/MS2/MS3/MS5.

### `merchant.approved`
* **Rôle :** Dossier commerçant `PENDING` approuvé par un administrateur ; autorise la création et la publication d'offres.
* **Déclencheur :** `POST /api/admin/merchants/:id/approve` (ADMIN). Refusé si le dossier n'est pas `PENDING` ou s'il est suspendu.
* **Consommateurs :** MS1 (statut boutique), MS2 (droits de publication), MS5 (e-mail d'approbation).
* **Payload :**
```typescript
{
  shopId: string;
  userId: string;        // propriétaire (VerificationRequest.userId)
  merchantId: string;    // = userId (alias de compatibilité)
  adminId: string;       // req.user.sub de l'admin
  decidedAt: string;     // ISO 8601 UTC
}
```

### `merchant.rejected`
* **Rôle :** Dossier commerçant `PENDING` rejeté avec motif ; la boutique n'est pas activée.
* **Déclencheur :** `POST /api/admin/merchants/:id/reject` avec `{ reason }` (5 caractères minimum). Refusé si le dossier n'est pas `PENDING` ou s'il est suspendu.
* **Consommateurs :** non déclarés côté MS4 — à confirmer avec MS1/MS5.
* **Payload :**
```typescript
{
  shopId: string;
  userId: string;
  merchantId: string;    // = userId
  adminId: string;
  reason: string;        // motif saisi par l'admin
  decidedAt: string;     // ISO 8601 UTC
}
```

### `merchant.suspended`
* **Rôle :** Suspend une boutique et ordonne le masquage/blocage de ses offres. Deux chemins produisent le même événement :
  * **Automatique** — `POST /api/reports` : dès que le nombre de **clients distincts** ayant un signalement `OPEN` (depuis la dernière réactivation) atteint `REPORT_SUSPENSION_THRESHOLD` (défaut **5**), la suspension est enregistrée dans la transaction du signalement puis publiée après commit.
  * **Manuel** — `POST /api/admin/accounts/:id/suspend` lorsque `:id` correspond au `shopId` ou au `userId` d'un dossier `VerificationRequest` ; le motif vient du corps de requête (défaut `ADMIN_MANUAL_SUSPENSION`).
* **Différences :** le payload **ne contient pas** de champ `automatic`. En automatique, `reason` vaut littéralement `THRESHOLD_EXCEEDED_5_REPORTS` (chaîne fixe, même si le seuil d'environnement change) et `totalReports` = nombre de **reporters distincts**. En manuel, `reason` est libre et `totalReports` = nombre de signalements `OPEN` de la boutique (peut être `0`). Aucun événement n'est publié si la boutique est déjà suspendue.
* **Consommateurs :** MS1 (statut SUSPENDED), MS2 (masquage des offres), MS3 (blocage des réservations), MS5 (notification).
* **Payload :**
```typescript
{
  shopId: string;
  userId: string;
  merchantId: string;    // = userId
  reason: string;
  totalReports: number;  // 0 si suspension manuelle sans signalement
  suspendedAt: string;   // ISO 8601 UTC
}
```

### `merchant.reactivated`
* **Rôle :** Réactivation manuelle d'une boutique suspendue. Effets transactionnels : statut `SUSPENDED` → `APPROVED`, `suspendedAt`/`suspensionReason` effacés, signalements `OPEN` archivés (le compteur de 5 repart à zéro), sanctions actives levées.
* **Déclencheur :** `POST /api/admin/accounts/:id/reactivate` lorsque `:id` correspond à un dossier boutique suspendu. Aucun chemin automatique.
* **Consommateurs :** non déclarés côté MS4 — à confirmer avec MS1/MS2/MS3/MS5.
* **Payload :**
```typescript
{
  shopId: string;
  userId: string;
  merchantId: string;      // = userId
  adminId: string;
  reactivatedAt: string;   // ISO 8601 UTC
}
```

### `user.suspended`
* **Rôle :** Suspension d'un compte **sans dossier commerçant** correspondant.
* **Déclencheur :** `POST /api/admin/accounts/:id/suspend` lorsque `:id` ne correspond à aucun `VerificationRequest` (`shopId` ou `userId`). Si un dossier existe, c'est `merchant.suspended` qui est publié à la place.
* **Consommateurs :** non déclarés côté MS4 — à confirmer avec MS1/MS5.
* **Payload :**
```typescript
{
  userId: string;
  adminId: string;
  reason: string;         // défaut ADMIN_MANUAL_SUSPENSION
  suspendedAt: string;    // ISO 8601 UTC
}
```

### `user.reactivated`
* **Rôle :** Réactivation d'un compte utilisateur sans dossier commerçant.
* **Déclencheur :** `POST /api/admin/accounts/:id/reactivate` lorsqu'aucun dossier n'existe et qu'une sanction active est trouvée ; les sanctions actives sont levées avant publication.
* **Consommateurs :** non déclarés côté MS4 — à confirmer avec MS1/MS5.
* **Payload :**
```typescript
{
  userId: string;
  adminId: string;
  reactivatedAt: string;  // ISO 8601 UTC
}
```

### `review.created`
* **Rôle :** Un avis vérifié (1 à 5 étoiles) vient d'être publié ; émis après commit, immédiatement suivi de `shop.rating_updated`.
* **Déclencheur :** `POST /api/reviews` (rôle `CUSTOMER`, réservation retirée éligible).
* **Consommateurs :** non déclarés côté MS4 — à confirmer avec MS2/MS5.
* **Payload :**
```typescript
{
  reviewId: string;
  shopId: string;
  offerId: string | null;   // null possible si la réservation n'a pas d'offerId
  customerId: string;
  rating: number;           // entier 1..5
  createdAt: string;        // ISO 8601 UTC
}
```
* **Note :** le commentaire et le nom du client ne sont **pas** publiés (confidentialité).

### `offer.date_verified`
* **Rôle :** Verdict favorable de vérification de la date de péremption, soit par OCR (`MATCH`), soit par approbation manuelle d'un administrateur.
* **Déclencheurs :**
  * Automatique : consommation de `offer.needs_verification` avec résultat OCR `MATCH`.
  * Manuel : `POST /api/admin/date-checks/:id/decide` (`APPROVE`) ou `POST /api/admin/offers/:id/moderate` (`APPROVE`), sur une vérification `MANUAL_REVIEW`/`PENDING`. L'approbation d'une date expirée est refusée (`409`).
* **Consommateurs :** MS2 (Catalogue), MS5 (notification commerçant).
* **Payload :**
```typescript
{
  offerId: string;
  shopId: string;                     // shopId MS2, sinon merchantId, sinon "unknown-shop"
  verificationEventId: string | null; // identifiant de corrélation fourni par MS2 (voir note)
  result: 'MATCH';
  confidence: number;                 // 0..1 (2 décimales en auto ; confidence existante ou 1 en manuel)
  extractedDate: string | null;       // YYYY-MM-DD lu par OCR
  typedDate: string;                  // YYYY-MM-DD normalisée (Africa/Algiers)
  verified: true;
  verifiedDate: string;               // extractedDate ?? typedDate
}
```
* **`verificationEventId` :** champ **facultatif** du payload `offer.needs_verification` fourni par MS2. MS4 le stocke dans `DateCheck` et le renvoie tel quel ; il vaut `null` s'il est absent. Ce n'est **pas** l'`eventId` de l'enveloppe RabbitMQ.

### `offer.date_verified.rejected`
* **Rôle :** Verdict défavorable : date lue différente de la date déclarée (`MISMATCH`), date déjà expirée (`EXPIRED_DATE`), ou refus manuel de l'administrateur.
* **Déclencheurs :** OCR automatique (`MISMATCH` ou `EXPIRED_DATE`) ; `REJECT` via `POST /api/admin/date-checks/:id/decide` ou `POST /api/admin/offers/:id/moderate`.
* **Consommateurs :** MS2 (Catalogue), MS5 (notification commerçant).
* **Payload :**
```typescript
{
  offerId: string;
  shopId: string;
  verificationEventId: string | null;
  result: 'MISMATCH' | 'EXPIRED_DATE';  // un refus manuel force 'MISMATCH'
  confidence: number;
  extractedDate: string | null;
  typedDate: string;
  verified: false;
  rejectionReason: string;  // message OCR, ou note admin / "Date de péremption refusée par la modération."
}
```

### `offer.manual_review`
* **Rôle :** L'OCR n'a pas pu trancher ; la vérification est placée en file de modération manuelle (`DateCheck.status = MANUAL_REVIEW`).
* **Déclencheur :** consommation de `offer.needs_verification` avec résultat OCR `UNCERTAIN` : confiance sous `OCR_CONFIDENCE_THRESHOLD` (défaut **0.7**), aucune date extractible, photo absente, ou échec de téléchargement/OCR (confiance `0`).
* **Consommateurs :** non déclarés côté MS4 — à confirmer avec MS2 (et MS5 pour la notification).
* **Payload :**
```typescript
{
  offerId: string;
  shopId: string;
  verificationEventId: string | null;
  result: 'UNCERTAIN';
  confidence: number;            // 0 si aucune image ou échec OCR
  extractedDate: string | null;  // null si aucune date lue
  typedDate: string;
}
```
* **Note :** aucun champ `verified` ni `rejectionReason` n'est émis ; la décision finale produira `offer.date_verified` ou `offer.date_verified.rejected`.

#### Récapitulatif des issues OCR

| Résultat OCR | Condition | Événement publié |
|---|---|---|
| `MATCH` | date extraite = date saisie, confiance ≥ seuil, date ≥ aujourd'hui | `offer.date_verified` |
| `MISMATCH` | confiance ≥ seuil, date extraite ≠ date saisie, non expirée | `offer.date_verified.rejected` |
| `EXPIRED_DATE` | date extraite < aujourd'hui (même si = date saisie) | `offer.date_verified.rejected` |
| `UNCERTAIN` | confiance < seuil, aucune date, photo absente ou OCR en échec | `offer.manual_review` |

Les dates sont normalisées en `YYYY-MM-DD` et comparées dans le fuseau `Africa/Algiers` (UTC+1).

### `shop.rating_updated`
* **Rôle :** Diffuse la note moyenne recalculée après création d'un avis ou suppression d'un avis par un administrateur (événement réellement publié par MS4).
* **Déclencheurs :** `POST /api/reviews` (suivi de `review.created`) ; `DELETE /api/admin/reviews/:id`.
* **Consommateurs :** MS1 (profil shop), MS2 (snapshot catalogue).
* **Payload :**
```typescript
{
  shopId: string;
  averageRating: number;   // arrondi à 2 décimales
  totalReviews: number;
}
```

### Événements consommés par MS4

| Routing key | Émetteur | File durable | Usage |
|---|---|---|---|
| `merchant.submitted`, `shop.created`, `shop.documents_uploaded` | MS1 | `q.ms4-trust.merchants` | Upsert du dossier `VerificationRequest` (PENDING) |
| `offer.needs_verification` | MS2 | `q.ms4-trust.ocr` | OCR Tesseract puis publication du verdict |
| `reservation.created`, `reservation.picked_up` | MS3 | `q.ms4-trust.reservations` | Éligibilité avis/signalement (`EligibleReservation`) |

L'idempotence est assurée par `ProcessedEvent.eventId` (contrainte unique) : un événement déjà traité est ignoré.
