# Messages à envoyer aux équipes MS2 / MS3 / MS4 / MS5

> **Contexte :** MS1 (Accounts & Shops) tourne désormais en Django/DRF.
> Branche : `feature/ms1-accounts` — commit `f01dd80`.
> Exchange RabbitMQ : `forsa.events` (topic, durable).
> Dernière mise à jour : 2026-12-09.

## Vue d'ensemble

| Service | MS1 lui envoie | Il envoie à MS1 | Action attendue |
|---|---|---|---|
| **MS2** | `shop.created`, `shop.updated`, `shop.status_changed` | aucun événement métier | Vérifier la consommation des `shop.*` et tolérer les variantes de `shop.status_changed` |
| **MS3** | aucun événement (MS3 consomme `merchant.suspended` émis par **MS4**) | `reservation.picked_up` (et `reservation.*`) | Ajouter `offer.expired` ; confirmer le besoin métier de `reservation.picked_up` côté MS1 |
| **MS4** | `merchant.submitted`, `shop.documents_uploaded` | `merchant.approved/rejected/suspended/reactivated`, `user.suspended/reactivated` | Confirmer les payloads et le téléchargement des documents avec JWT admin |
| **MS5** | `email.send`, `telegram.challenge.created`, `telegram.send.otp`, `telegram.send.message`, `user.registered` | `telegram.contact.received`, `telegram.contact.rejected` | Ajouter les notifications de modération (`merchant.*`, `user.*`, `user.registered`) |

---

## 1. Message à envoyer à MS2 (Catalogue)

**Objet : MS1 → MS2 — événements boutique et JWT**

Bonjour l’équipe MS2,

MS1 est maintenant en Django/DRF et publie toujours ses événements sur l’exchange `forsa.events`. Rien ne change dans le nom des routing keys, mais je te confirme le contrat actuel.

### Ce que MS1 t’envoie

**`shop.created`** — à la création d’une boutique :

```json
{
  "shopId": "uuid-shop",
  "merchantId": "uuid-user",
  "userId": "uuid-user",
  "name": "Boulangerie La Rose",
  "address": "15 Rue Didouche Mourad, Alger",
  "latitude": 36.7689,
  "longitude": 3.0544,
  "phone": "+213550000011",
  "status": "PENDING"
}
```

**`shop.updated`** — à chaque modification du profil boutique :

```json
{
  "shopId": "uuid-shop",
  "merchantId": "uuid-user",
  "userId": "uuid-user",
  "name": "Boulangerie La Rose",
  "address": "15 Rue Didouche Mourad, Alger",
  "latitude": 36.7689,
  "longitude": 3.0544,
  "phone": "+213550000011",
  "status": "ACTIVE",
  "shopStatus": "APPROVED"
}
```

**`shop.status_changed`** — quand le statut change (validation admin MS1 ou décision MS4) :

```json
{
  "shopId": "uuid-shop",
  "merchantId": "uuid-user",
  "userId": "uuid-user",
  "status": "SUSPENDED",
  "shopStatus": "SUSPENDED",
  "reason": "Signalements répétés"
}
```

⚠️ Le payload de `shop.status_changed` peut être partiel selon l’origine :
- `merchant.rejected` → `shopId`, `status`, `reason` uniquement ;
- `merchant.suspended` → pas de `shopStatus` ;
- `merchant.approved` / `merchant.reactivated` → pas de `reason`.

Merci de me confirmer que MS2 tolère ces variantes. Si tu préfères un payload strict et complet, je le normalise côté MS1.

### Ce que MS1 attend de MS2

MS1 ne consomme actuellement **aucun événement émis par MS2**. Les événements `offer.*` (`offer.needs_verification`, `offer.published`, `offer.sold_out`, `offer.expired`, `offer.withdrawn`) ne sont pas traités par MS1.

MS2 doit continuer à consommer :
- `merchant.approved`, `merchant.rejected`, `merchant.suspended`, `merchant.reactivated` (émis par **MS4**) ;
- `shop.rating_updated` (émis par **MS4**) ;
- `offer.date_verified`, `offer.date_verified.rejected`, `offer.manual_review` (émis par **MS4**).

### JWT

MS1 reste l’unique émetteur des JWT RS256. Deux évolutions :

- `role` reflète désormais le **rôle actif** : `MERCHANT` en mode merchant, `ADMIN` pour un admin, sinon `CUSTOMER` ;
- `roles[]` et `mode` restent inchangés.

Si MS2 résout le rôle avec `roles` + `mode`, aucune modification n’est nécessaire. La clé publique est disponible sur :

```
GET /api/auth/public-key
```

- `Accept: application/json` → `{ "publicKey": "...", "algorithm": "RS256", "issuer": "forsa-ms1-accounts" }`
- sinon → PEM brut
- `?output=json` ou `?output=pem` pour forcer

### Ce que je te demande

1. Confirmer que MS2 consomme bien `shop.created`, `shop.updated`, `shop.status_changed`.
2. Confirmer que les variantes de `shop.status_changed` ne cassent pas ton consumer.
3. Me dire si tu veux que MS1 consomme `offer.expired` / `offer.sold_out` / `offer.published` pour un besoin précis. Aujourd’hui MS1 ne les traite pas.

Merci !

---

## 2. Message à envoyer à MS3 (Réservations)

**Objet : MS1 → MS3 — JWT, réservations et événements manquants**

Bonjour l’équipe MS3,

MS1 est maintenant en Django/DRF. Point important : **MS1 n’émet pas `merchant.suspended`**. Cet événement appartient à MS4. MS3 doit continuer à l’écouter depuis `forsa.events`, comme aujourd’hui.

### Ce que MS1 t’envoie

Aucun événement métier directement. MS3 consomme :
- `merchant.suspended` → émis par **MS4** ;
- éventuellement `offer.expired` → émis par **MS2** (voir plus bas).

### Ce que MS3 envoie à MS1

MS1 consomme `reservation.picked_up` sur la file `q.ms1-accounts.merchant.events`.

Payload actuel :

```json
{
  "reservationId": "uuid-reservation",
  "customerId": "uuid-client",
  "shopId": "uuid-shop",
  "offerId": "uuid-offer"
}
```

⚠️ Aujourd’hui MS1 **journalise seulement** cet événement : il ne met pas encore à jour de compteur de ventes. Si tu attends une mise à jour métier côté MS1, il faut me préciser :
- quel champ MS1 doit mettre à jour ;
- si `quantity` doit être ajouté au payload (il n’est pas présent dans `reservation.picked_up`).

Les événements `reservation.created`, `reservation.expired`, `reservation.cancelled`, `reservation.refused` ne sont **pas** consommés par MS1.

### JWT

MS1 reste l’émetteur unique des JWT RS256. Deux évolutions :

- `role` suit désormais le **rôle actif** : `MERCHANT` en mode merchant, `ADMIN` pour un admin, sinon `CUSTOMER` ;
- `roles[]` et `mode` restent inchangés.

Cela corrige les `403` de `requireRole('MERCHANT')` / `requireRole('ADMIN')` dans MS3/MS4. Aucun changement de code n’est nécessaire côté MS3 si tu utilises `req.user.role`.

Clé publique :

```
GET /api/auth/public-key
```

`Accept: application/json` → JSON ; sinon PEM ; `?output=json|pem` pour forcer.

### Ce que je te demande

1. **Ajouter la consommation de `offer.expired`** (émis par MS2) pour annuler les réservations en attente quand une offre expire.
2. Éventuellement consommer `user.suspended` (émis par MS4) pour bloquer la création de réservation d’un client suspendu.
3. Me confirmer si `reservation.picked_up` doit déclencher une action métier côté MS1 (compteur de ventes, etc.) et avec quels champs.

Merci !

---

## 3. Message à envoyer à MS4 (Trust & Moderation)

**Objet : MS1 → MS4 — dossiers marchands, documents et événements de modération**

Bonjour l’équipe MS4,

MS1 est maintenant en Django/DRF. Voici le contrat actuel entre MS1 et MS4.

### Ce que MS1 t’envoie

**`merchant.submitted`** — quand un commerçant téléverse ses pièces légales :

```json
{
  "shopId": "uuid-shop",
  "merchantId": "uuid-user",
  "userId": "uuid-user",
  "name": "Boulangerie La Rose",
  "documentsCount": 3,
  "documents": [
    {
      "id": "uuid-document",
      "type": "COMMERCIAL_REGISTER",
      "fileUrl": "/api/shops/uuid-shop/documents/uuid-document",
      "originalName": "registre.pdf",
      "size": 48213
    }
  ]
}
```

**`shop.documents_uploaded`** — alias de `merchant.submitted`, même payload, publié au même moment.

Les documents se téléchargent ensuite avec un **JWT `ADMIN` relayé** :

```
GET /api/shops/{shopId}/documents
GET /api/shops/{shopId}/documents/{documentId}
```

La première route renvoie `{ "documents": [...] }`, la seconde le binaire.

### Ce que MS1 attend de MS4

MS1 consomme sur `q.ms1-accounts.merchant.events` :

- `merchant.approved` :

```json
{
  "shopId": "uuid-shop",
  "userId": "uuid-user",
  "merchantId": "uuid-user",
  "adminId": "uuid-admin",
  "decidedAt": "2026-12-09T09:00:00.000Z"
}
```

- `merchant.rejected` : mêmes champs + `reason`.
- `merchant.suspended` :

```json
{
  "shopId": "uuid-shop",
  "userId": "uuid-user",
  "merchantId": "uuid-user",
  "reason": "Signalements répétés",
  "totalReports": 5,
  "suspendedAt": "2026-12-09T09:00:00.000Z"
}
```

- `merchant.reactivated` : `shopId`, `userId`, `merchantId`, `adminId`, `reactivatedAt`.
- `shop.rating_updated` : consommé par MS1 mais **seulement journalisé** aujourd’hui.

MS1 consomme sur `q.ms1-accounts.account.events` :

- `user.suspended` :

```json
{
  "userId": "uuid-user",
  "adminId": "uuid-admin",
  "reason": "THRESHOLD_EXCEEDED_5_REPORTS",
  "suspendedAt": "2026-12-09T09:00:00.000Z"
}
```

- `user.reactivated` :

```json
{
  "userId": "uuid-user",
  "adminId": "uuid-admin",
  "reactivatedAt": "2026-12-09T09:00:00.000Z"
}
```

MS1 accepte aussi les alias historiques `account.suspended` / `account.reactivated`.

### Important : pas de republication

MS1 **ne republie pas** `merchant.*` ni `user.*`. Il met à jour ses statuts puis publie :
- `shop.status_changed` ;
- `account.status.changed`.

C’est volontaire pour éviter les doublons de notifications côté MS5.

### JWT et clé publique

MS4 lit la clé publique via Axios :

```
GET /api/auth/public-key
```

MS1 renvoie désormais du JSON `{ "publicKey", "algorithm", "issuer" }` quand l’en-tête `Accept: application/json` est présent, et du PEM sinon. `MS1_PUBLIC_KEY_URL` n’a pas besoin de changer.

### Ce que je te demande

1. Confirmer que MS4 consomme bien `merchant.submitted` et `shop.documents_uploaded` avec `documents[]`.
2. Confirmer que le téléchargement des documents se fait bien avec le JWT admin (routes MS1 ci-dessus).
3. Me dire si `shop.rating_updated` doit mettre à jour quelque chose côté MS1 (note stockée, compteur, etc.) : aujourd’hui MS1 ne fait que logger.
4. Ne pas attendre de MS1 qu’il republie `merchant.*` / `user.*`.

Merci !

---

## 4. Message à envoyer à MS5 (Notifications)

**Objet : MS1 → MS5 — notifications à ajouter et contrat actuel**

Bonjour l’équipe MS5,

MS1 est maintenant en Django/DRF. Voici les événements que MS1 envoie et ceux que MS5 doit ajouter pour couvrir la modération.

### Ce que MS1 envoie à MS5

**`email.send`** — templates utilisés :

| Template | Déclencheur |
|---|---|
| `verify` | Vérification d’adresse e-mail à l’inscription |
| `recovery` | Récupération de numéro de téléphone |
| `phone-change-pending` | Changement de numéro marchand en attente |
| `phone-changed` | Numéro changé / activé |

```json
{
  "eventId": "evt-email-verify-...",
  "to": "client1@forsa.dz",
  "template": "verify",
  "locale": "fr",
  "data": { "code": "123456" },
  "code": "123456"
}
```

**`telegram.challenge.created`** :

```json
{
  "challengeId": "uuid-challenge",
  "nonceHash": "sha256...",
  "phone": "+213550000010",
  "expiresAt": "2026-12-09T09:10:00+00:00"
}
```

**`telegram.send.otp`** :

```json
{
  "chatId": "5736753265",
  "code": "623562",
  "expiresAt": "2026-12-09T09:05:00+00:00",
  "challengeId": "uuid-challenge"
}
```

**`telegram.send.message`** :

```json
{
  "chatId": "5736753265",
  "text": "✅ Votre numéro a été mis à jour avec succès !"
}
```

**`user.registered`** :

```json
{
  "userId": "uuid-user",
  "email": "client1@forsa.dz",
  "role": "CUSTOMER",
  "fullName": "Client Un"
}
```

⚠️ Aujourd’hui la version Django de MS5 **ne consomme pas** `user.registered`. Le message part dans RabbitMQ mais aucune notification de bienvenue n’est générée.

### Ce que MS5 envoie à MS1

**`telegram.contact.received`** :

```json
{
  "challengeId": "uuid-challenge",
  "phone": "+213550000010",
  "telegramUserId": "5736753265",
  "chatId": "5736753265"
}
```

**`telegram.contact.rejected`** :

```json
{
  "challengeId": "uuid-challenge",
  "reason": "PHONE_MISMATCH",
  "telegramUserId": "5736753265",
  "chatId": "5736753265"
}
```

MS1 les consomme sur :
- `q.ms1-accounts.telegram.contact.received`
- `q.ms1-accounts.telegram.contact.rejected`

### Ce qu’il manque côté MS5 Django

La version Django ne consomme pas encore les événements de modération. À ajouter :

- `merchant.approved` → e-mail de félicitations au commerçant ;
- `merchant.rejected` → e-mail de rejet avec motif ;
- `merchant.suspended` → e-mail de suspension ;
- `merchant.reactivated` → e-mail de réactivation ;
- `user.suspended` → e-mail de suspension de compte client ;
- `user.reactivated` → e-mail de réactivation ;
- `user.registered` → e-mail de bienvenue.

⚠️ **Attention aux doublons.** MS1 republie `shop.status_changed` et `account.status.changed` après avoir consommé les événements MS4. MS5 doit consommer **une seule source** :

- recommandé : les événements **MS4** (`merchant.*`, `user.*`), qui sont la source de vérité ;
- ou alors les événements **MS1** (`shop.status_changed`, `account.status.changed`), mais pas les deux.

Ne pas consommer à la fois `merchant.suspended` (MS4) et `account.status.changed` (MS1) pour le même compte, sinon double notification.

### Ce que je te demande

1. Ajouter les consumers de modération listés ci-dessus.
2. Ajouter `user.registered` pour l’e-mail de bienvenue.
3. Choisir une seule source pour les notifications de statut (MS4 recommandé) et me le confirmer.
4. Confirmer que les templates `verify`, `recovery`, `phone-change-pending`, `phone-changed` sont toujours supportés.

Merci !

---

## Annexe — rappel du contrat commun

### Enveloppe RabbitMQ

```json
{
  "eventId": "uuid",
  "type": "shop.created",
  "name": "shop.created",
  "occurredAt": "2026-12-09T09:00:00.000Z",
  "data": { "...": "..." },
  "payload": { "...": "..." }
}
```

Routing key = `type` = `name`. Exchange : `forsa.events`.

### JWT émis par MS1

Claims utiles :

| Claim | Valeur |
|---|---|
| `sub` | UUID utilisateur |
| `roles` | tous les rôles du compte |
| `mode` | `customer` ou `merchant` |
| `role` | rôle actif : `MERCHANT`, `ADMIN` ou `CUSTOMER` |
| `shopId` | UUID boutique ou `null` |
| `shopStatus` | statut de vérification de la boutique |
| `merchantId` | UUID commerçant ou `null` |
| `email`, `emailVerified`, `phone`, `fullName` | identité |
| `iss` | `forsa-ms1-accounts` |

Clé publique :

```
GET /api/auth/public-key
GET /api/auth/jwks
```

- JSON si `Accept: application/json` ;
- PEM sinon ;
- `?output=json` / `?output=pem` pour forcer.

### Files MS1

| File | Routing keys |
|---|---|
| `q.ms1-accounts.merchant.events` | `merchant.*`, `reservation.picked_up`, `shop.rating_updated` |
| `q.ms1-accounts.account.events` | `account.suspended`, `account.reactivated`, `user.suspended`, `user.reactivated` |
| `q.ms1-accounts.telegram.contact.received` | `telegram.contact.received` |
| `q.ms1-accounts.telegram.contact.rejected` | `telegram.contact.rejected` |
