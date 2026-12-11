# FORSA (فرصة) — Catalogue Officiel des Événements RabbitMQ
**Version :** 2.0 (Contrat d'intégration unifié MS1, MS2, MS3, MS4, MS5)  
**Exchange :** `forsa.events` (Type : `topic`, Durable)  
**Convention de routage :** `<entité>.<action>` (ex: `user.registered`, `shop.created`, `offer.published`)  
**Dead-Letter Queue :** `forsa.dlq` (après échec de traitement)  
**Broker unifié (S0 - 10.0.0.10:5672) :** `amqp://forsa_user:forsa_password@10.0.0.10:5672`

---

## 1. Structure de l'Enveloppe Standard (DomainEvent)
Tous les messages publiés sur `forsa.events` respectent obligatoirement cette enveloppe standard JSON :

```typescript
interface EventEnvelope<T> {
  eventId: string;       // UUID v4 unique pour garantir l'idempotence des consommateurs
  type: string;          // Routing key (ex: "shop.created", "offer.published")
  occurredAt: string;    // Horodatage ISO 8601 UTC (ex: "2026-11-21T12:00:00.000Z")
  payload: T;            // Données métier typées (alias standard accessible via event.payload ou event.data)
}
```

---

## 2. Événements émis par MS1 (Accounts & Shops — Hambli Hiba)

### `user.registered`
* **Rôle :** Émis lors de la création d'un nouveau compte client ou commerçant pour permettre aux services consommateurs (ex. MS5) d'enregistrer l'utilisateur et son adresse e-mail. *(Note : la vérification d'e-mail par code OTP à 6 chiffres est envoyée via l'événement `email.send` avec `template: "verify"`, et non via un lien `verificationToken`.)*
* **Consommateurs :** MS5 (Notifications)
* **Payload :**
```json
{
  "userId": "uuid",
  "email": "client@example.com",
  "role": "CUSTOMER",
  "fullName": "Karim Benali"
}
```

### `password.reset_requested`
* **Rôle :** Déclenche l'envoi de l'e-mail de réinitialisation de mot de passe.
* **Consommateurs :** MS5 (Notifications)
* **Payload :**
```json
{
  "userId": "uuid",
  "email": "client@example.com",
  "resetToken": "token-reset-xyz",
  "expiresAt": "2026-11-21T13:00:00.000Z"
}
```

### `shop.created`
* **Rôle :** Informe MS2 pour l'initialisation du snapshot de la boutique (`shop_snapshots`), ainsi que MS4/MS5.
* **Consommateurs :** MS2 (Catalogue - initialisation snapshot), MS4, MS5
* **Payload :**
```json
{
  "shopId": "uuid-boutique",
  "merchantId": "uuid-utilisateur-commercant",
  "userId": "uuid-utilisateur-commercant",
  "name": "Boulangerie La Rose",
  "address": "12 Rue des Frères, Boumerdès",
  "latitude": 36.7588,
  "longitude": 3.4756,
  "phone": "+213555123456",
  "status": "PENDING"
}
```

### `shop.updated`
* **Rôle :** Notifie MS2 d'une modification des informations de la boutique (nom, coordonnées GPS, adresse).
* **Consommateurs :** MS2 (Catalogue - mise à jour `shop_snapshots`)
* **Payload :**
```json
{
  "shopId": "uuid-boutique",
  "merchantId": "uuid-utilisateur-commercant",
  "userId": "uuid-utilisateur-commercant",
  "name": "Boulangerie La Rose Gourmande",
  "address": "14 Rue des Frères, Boumerdès",
  "latitude": 36.7590,
  "longitude": 3.4760,
  "locationCleared": false,
  "phone": "+213555123456",
  "status": "APPROVED"
}
```
* **Note `locationCleared` (obligatoire pour MS2) :** MS1 envoie `locationCleared: true` avec `latitude: null` et `longitude: null` quand la position de la boutique est effacée — soit parce que l'adresse a changé et que le géocodage a échoué, soit parce que le commerçant a explicitement envoyé `latitude`/`longitude` à `null`. Dans ce cas, le consommateur MS2 **doit effacer les anciennes coordonnées** du snapshot (les remettre à `null`/0.0) au lieu de conserver les précédentes valeurs, et exclure cette boutique des recherches par rayon et du tri par distance (la traiter comme sans coordonnées, jamais comme (0, 0)). Si `locationCleared: false`, `latitude`/`longitude` contiennent les coordonnées actuelles à appliquer.

### `shop.status_changed`
* **Rôle :** Notifie MS2 du changement de statut d'une boutique (`APPROVED`, `SUSPENDED`, `PENDING`).
* **Consommateurs :** MS2 (Catalogue - mise à jour du statut `shop_snapshots`)
* **Payload :**
```json
{
  "shopId": "uuid-boutique",
  "merchantId": "uuid-utilisateur-commercant",
  "userId": "uuid-utilisateur-commercant",
  "status": "APPROVED",
  "reason": "Documents validés"
}
```

### `merchant.submitted`
* **Rôle :** Notifie MS4 qu'un commerçant a téléversé ses pièces légales pour examen.
* **Consommateurs :** MS4 (Trust & Moderation)
* **Payload :**
```json
{
  "shopId": "uuid-boutique",
  "merchantId": "uuid-utilisateur-commercant",
  "userId": "uuid-utilisateur-commercant",
  "name": "Boulangerie La Rose",
  "documentsCount": 3,
  "documents": [
    {
      "id": "uuid-document",
      "type": "COMMERCIAL_REGISTER",
      "fileUrl": "/api/shops/uuid-boutique/documents/uuid-document",
      "originalName": "registre.pdf",
      "size": 48213
    }
  ]
}
```
> `fileUrl` est un chemin relatif servi par MS1 (`GET /api/shops/<shopId>/documents/<id>`),
> protégé par un JWT `ADMIN`. MS4 relaie cet appel avec le jeton de l'admin.

### `shop.documents_uploaded`
* **Rôle :** Alias de `merchant.submitted` (même payload) pour les consommateurs
  qui suivent le cycle de vie documentaire de la boutique.
* **Émetteur :** MS1, au même moment que `merchant.submitted`.
* **Consommateurs :** MS4 (dossier `VerificationRequest`).

### `account.status.changed`
* **Rôle :** Notifie MS2/MS5 qu'un compte a changé d'état (`ACTIVE` / `SUSPENDED`).
* **Émetteur :** MS1, après application d'une décision MS4 ou d'une action admin.
* **Consommateurs :** MS5 (notification). MS2 ne consomme pas encore cet
  événement : la suspension d'un commerçant passe par `merchant.*` ; un client
  n'a pas d'offres à masquer.
* **Payload :**
```json
{
  "userId": "uuid-utilisateur",
  "status": "SUSPENDED",
  "reason": "THRESHOLD_EXCEEDED_5_REPORTS",
  "changedAt": "2026-11-21T12:00:00.000Z"
}
```

> **Propriété des événements de modération.** MS4 est l'émetteur unique de
> `merchant.approved`, `merchant.suspended`, `merchant.reactivated`,
> `merchant.rejected`, `user.suspended` et `user.reactivated` (voir §5). MS1
> **ne les publie plus** ; il les consomme pour mettre à jour ses statuts, puis
> publie ses propres événements d'état `shop.status_changed` et
> `account.status.changed`. Cela évite les notifications en double côté MS5.
> MS1 accepte aussi les alias historiques `account.suspended` /
> `account.reactivated` (mêmes payloads).

---

## 3. Événements émis par MS2 (Catalogue & Search — Mokrani May Lydia)

### `offer.needs_verification`
* **Rôle :** Déclenché lors de la création d'un panier emballé nécessitant une vérification OCR de date.
* **Consommateurs :** MS4 (Trust & Moderation)
* **Payload :**
```json
{
  "offerId": "uuid-offre",
  "merchantId": "uuid-commercant",
  "shopId": "uuid-boutique",
  "productExpiryDate": "2026-12-31T00:00:00.000Z",
  "typedExpiryDate": "2026-12-31T00:00:00.000Z",
  "photoUrl": "http://10.0.0.12:3002/media/photo.jpg",
  "datePhotoUrl": "http://10.0.0.12:3002/media/photo.jpg"
}
```

### `offer.published`
* **Rôle :** Offre active et visible sur le catalogue public.
* **Consommateurs :** MS5 (Notifications)
* **Payload :**
```json
{
  "offerId": "uuid-offre",
  "merchantId": "uuid-commercant",
  "shopId": "uuid-boutique",
  "categoryId": "uuid-categorie",
  "name": "Panier viennoiseries du soir",
  "originalPrice": 1200,
  "discountedPrice": 450,
  "quantityAvailable": 5
}
```

### `offer.expired`
* **Rôle :** Retrait de l'offre expirée par cron job / dépassement de la date/heure de validité et retrait du catalogue.
* **Consommateurs :** MS3 (annule réservations en attente), MS5 (Notifications)
* **Payload :**
```json
{
  "offerId": "uuid-offre",
  "merchantId": "uuid-commercant",
  "shopId": "uuid-boutique"
}
```

### `offer.sold_out`
* **Rôle :** Quantité disponible tombée à 0.
* **Consommateurs :** MS5 (Notifications)
* **Payload :**
```json
{
  "offerId": "uuid-offre",
  "merchantId": "uuid-commercant",
  "shopId": "uuid-boutique"
}
```

---

## 4. Événements émis par MS3 (Reservations — Rebahi Doua)

### `reservation.created`
* **Rôle :** Confirmation de commande client, traçabilité et alerte commerçant.
* **Consommateurs :** MS4 (éligibilité future d'avis), MS5 (e-mail & notification push commerçant)
* **Payload :**
```json
{
  "reservationId": "uuid-reservation",
  "customerId": "uuid-client",
  "customerEmail": "client@example.com",
  "customerName": "Karim Benali",
  "shopId": "uuid-boutique",
  "offerId": "uuid-offre",
  "quantity": 2,
  "totalPrice": 900,
  "pickupCode": "FRS-8492",
  "pickupDeadline": "2026-11-21T20:00:00.000Z"
}
```

### `reservation.picked_up`
* **Rôle :** **Confirmation du retrait physique** : incrémente les compteurs de vente et ouvre le droit à l'avis client.
* **Consommateurs :** MS1 (compteur profil boutique), MS2 (incrémentation `shop_snapshots.sales_count`), MS4 (déblocage avis), MS5 (notification)
* **Payload :**
```json
{
  "reservationId": "uuid-reservation",
  "customerId": "uuid-client",
  "shopId": "uuid-boutique",
  "offerId": "uuid-offre",
  "quantity": 2,
  "completedAt": "2026-11-21T18:45:00.000Z"
}
```

### `reservation.expired` / `reservation.cancelled` / `reservation.refused`
* **Rôle :** Notifie l'annulation, l'expiration ou le refus d'une réservation (libère le stock via remise en stock / restitution et trace le no-show).
* **Consommateurs :** MS2 (remise en stock via appel synchrone /internal ou événement), MS5 (Notifications)
* **Payload :**
```json
{
  "reservationId": "uuid-reservation",
  "customerId": "uuid-client",
  "shopId": "uuid-boutique",
  "offerId": "uuid-offre",
  "reason": "DEADLINE_PASSED"
}
```

---

## 5. Événements émis par MS4 (Trust & Moderation — Rafes Maroua)

### `merchant.approved`
* **Rôle :** Validation administrative des justificatifs légaux d'un commerce.
* **Consommateurs :** MS1 (mise à jour statut), MS2 (activation des droits commerçant), MS5 (e-mail de félicitations)
* **Payload :**
```json
{
  "merchantId": "uuid-commercant",
  "shopId": "uuid-boutique",
  "userId": "uuid-commercant",
  "adminId": "uuid-admin",
  "decidedAt": "2026-11-21T12:00:00.000Z"
}
```

### `merchant.suspended`
* **Rôle :** Déclenché automatiquement suite à 5 signalements vérifiés ou par un administrateur.
* **Consommateurs :** MS1 (statut SUSPENDED), MS2 (masquage offres actives), MS3 (blocage commandes), MS5 (alerte)
* **Payload :**
```json
{
  "merchantId": "uuid-commercant",
  "shopId": "uuid-boutique",
  "userId": "uuid-commercant",
  "reason": "THRESHOLD_EXCEEDED_5_REPORTS",
  "totalReports": 5,
  "suspendedAt": "2026-11-21T12:00:00.000Z"
}
```

### `merchant.reactivated`
* **Rôle :** Réactivation d'un commerçant précédemment suspendu (décision MS4).
* **Consommateurs :** MS1 (statut ACTIVE + boutique APPROVED), MS2 (restauration des offres), MS3 (déblocage), MS5 (notification)
* **Payload :**
```json
{
  "merchantId": "uuid-commercant",
  "shopId": "uuid-boutique",
  "userId": "uuid-commercant",
  "reactivatedAt": "2026-11-21T12:00:00.000Z"
}
```
* **Déduplication MS5 :** `reactivatedAt` est **obligatoire** (même rôle que
  `decidedAt` pour `merchant.approved` et `suspendedAt` pour `merchant.suspended`).

### `user.suspended`
* **Rôle :** Suspension d'un compte client (signalements, fraude, décision admin).
* **Émetteur :** MS4 (Trust & Moderation).
* **Consommateurs :** MS1 (statut `SUSPENDED` + rejet immédiat des access tokens), MS5 (notification)
* **Alias accepté par MS1 :** `account.suspended` (nom historique documenté dans
  les anciennes versions de ce fichier). MS4 émet `user.suspended` ; MS1 écoute
  les deux noms sur la file `q.ms1-accounts.account.events`.
* **Payload :**
```json
{
  "userId": "uuid-utilisateur",
  "adminId": "uuid-admin",
  "reason": "THRESHOLD_EXCEEDED_5_REPORTS",
  "suspendedAt": "2026-11-21T12:00:00.000Z"
}
```

### `user.reactivated`
* **Rôle :** Réactivation d'un compte client précédemment suspendu.
* **Émetteur :** MS4 (Trust & Moderation).
* **Consommateurs :** MS1 (statut `ACTIVE`), MS5 (notification)
* **Alias accepté par MS1 :** `account.reactivated`.
* **Payload :**
```json
{
  "userId": "uuid-utilisateur",
  "adminId": "uuid-admin",
  "reactivatedAt": "2026-11-21T12:00:00.000Z"
}
```

### `offer.date_verified`
* **Rôle :** Date OCR validée avec succès.
* **Consommateurs :** MS2 (activation de l'offre `ACTIVE`), MS5 (notification)
* **Payload :**
```json
{
  "offerId": "uuid-offre",
  "shopId": "uuid-boutique",
  "verified": true,
  "result": "MATCH",
  "confidence": 0.94
}
```

### `offer.date_verified.rejected`
* **Rôle :** Date OCR rejetée ou illisible.
* **Consommateurs :** MS2 (passage statut à `REJECTED`), MS5 (notification refus avec motif)
* **Payload :**
```json
{
  "offerId": "uuid-offre",
  "verified": false,
  "rejectionReason": "Date de péremption dépassée ou étiquette illisible"
}
```

### `offer.manual_review`
* **Rôle :** Indique que l'offre nécessite une revue visuelle humaine (confiance OCR moyenne).
* **Consommateurs :** MS2 (maintien dans l'état `PENDING_VERIFICATION`)
* **Payload :**
```json
{
  "offerId": "uuid-offre",
  "reason": "Faible indice de confiance OCR"
}
```

### `shop.rating_updated`
* **Rôle :** Diffusion de la note moyenne recalculée suite à un avis client vérifié.
* **Consommateurs :** MS1 (profil boutique), MS2 (mise à jour `shop_snapshots.average_rating`)
* **Payload :**
```json
{
  "shopId": "uuid-boutique",
  "averageRating": 4.65,
  "salesCount": 38,
  "totalReviews": 38
}
```

---

## 6. Événements E-mail, Telegram & Notifications (MS1 <-> MS5)

### `email.send`
* **Rôle :** Demande à MS5 d'envoyer un e-mail transactionnel (vérification d'adresse par **code OTP à 6 chiffres**, récupération de téléphone par code OTP à 6 chiffres, ou alerte de changement de numéro). *Note : le flux réel de vérification e-mail utilise un code OTP à 6 chiffres saisi sur `POST /api/auth/email/verify` (TTL 10 min, 5 tentatives max), et non un lien cliquable.*
* **Émetteur :** MS1 (`EmailVerificationService`, `RecoveryService`)
* **Consommateurs :** MS5 (Notifications)
* **Payload (`template: "verify"` — vérification e-mail OTP 6 chiffres) :**
```json
{
  "eventId": "evt-email-verify-1733340000000-uuid-user",
  "to": "client@example.com",
  "template": "verify",
  "locale": "fr",
  "data": {
    "code": "482910"
  },
  "code": "482910"
}
```
* **Autres templates émis sur `email.send` par MS1 (`RecoveryService`) :**
  * `template: "recovery"` (code OTP 6 chiffres pour récupération de compte/téléphone, TTL 15 min) : `{ eventId, to, template: "recovery", locale, data: { code }, code }`
  * `template: "phone-change-pending"` (délai de sécurité commerçant approuvé) : `{ eventId, to, template: "phone-change-pending", delayHours, data: { delayHours } }`
  * `template: "phone-changed"` (confirmation d'activation du nouveau numéro) : `{ eventId, to, template: "phone-changed", data: {} }`

### `telegram.challenge.created`
* **Rôle :** Notifie MS5 qu'un défi Telegram (connexion, changement de numéro ou récupération) a été créé par MS1. Seul le condensat SHA-256 `nonceHash` transite sur le bus (jamais le nonce brut).
* **Émetteur :** MS1 (`AuthController.telegramStart`, `UserController.changePhoneVerify`, `RecoveryService.startRebindPhone`)
* **Consommateurs :** MS5 (Notifications / Telegram Bot)
* **Payload :**
```json
{
  "challengeId": "uuid-challenge",
  "nonceHash": "sha256-hex-64-chars",
  "phone": "+213555123456",
  "expiresAt": "2026-11-21T12:10:00.000Z"
}
```

### `telegram.send.otp`
* **Rôle :** Demande à MS5 d'envoyer un code OTP à 6 chiffres via le bot Telegram à un utilisateur déjà lié (`telegramChatId` connu).
* **Émetteur :** MS1 (`AuthController.telegramStart`, `UserController.changePhoneStart`, `auth-events.listener`)
* **Consommateurs :** MS5 (Notifications / Telegram Bot ; fallback local `TelegramService` MS1 si activé)
* **Payload :**
```json
{
  "chatId": "123456789",
  "code": "123456",
  "expiresAt": "2026-11-21T12:05:00.000Z",
  "challengeId": "uuid-challenge"
}
```

### `telegram.send.message`
* **Rôle :** Demande à MS5 d'envoyer un message texte libre via le bot Telegram (confirmation ou refus lors d'un changement/récupération de numéro).
* **Émetteur :** MS1 (`auth-events.listener`)
* **Consommateurs :** MS5 (Notifications / Telegram Bot ; fallback local `TelegramService` MS1 si activé)
* **Payload :**
```json
{
  "chatId": "123456789",
  "text": "✅ *Votre numéro a été mis à jour avec succès !*"
}
```

### `telegram.contact.received`
* **Rôle :** Transmet à MS1 le contact vérifié (numéro de téléphone + identifiants Telegram) partagé par l'utilisateur avec le bot Telegram pour un défi en cours.
* **Émetteur :** MS5 (Telegram Bot) *(ou fallback local `TelegramService` MS1)*
* **Consommateurs :** MS1 (Accounts & Auth — file partagée `q.ms1-accounts.telegram.contact.received`)
* **Payload :**
```json
{
  "challengeId": "uuid-challenge",
  "phone": "+213555123456",
  "telegramUserId": "123456789",
  "chatId": "123456789"
}
```

### `telegram.contact.rejected`
* **Rôle :** Informe MS1 qu'un partage de contact Telegram a été rejeté par MS5 (numéro non concordant, format invalide ou contact d'un tiers) afin de passer le défi en `FAILED` et journaliser l'incident.
* **Émetteur :** MS5 (Telegram Bot)
* **Consommateurs :** MS1 (Accounts & Auth — file partagée `q.ms1-accounts.telegram.contact.rejected`)
* **Payload :**
```json
{
  "challengeId": "uuid-challenge",
  "reason": "PHONE_MISMATCH",
  "telegramUserId": "123456789",
  "chatId": "123456789"
}
```
