# MS4 — Trust & Moderation Service 👤 @Rafes-Maroua

**Responsable :** Rafes Maroua (Personne 4)  
**Serveur de déploiement :** S4 (`10.0.0.14`)  
**Port HTTP :** `3004`  
**Base de données :** `forsa_ms4_trust` (PostgreSQL 16 - Port 5432 sur S4)  
**Routage Traefik :** `/api/reviews`, `/api/reports`, `/api/admin`  

---

## 📌 Rôles et Responsabilités
- **Analyse OCR (`Tesseract.js`) :** Consomme `offer.needs_verification` (MS2), extrait la date et publie `offer.date_verified` (`MATCH`), `offer.manual_review` (`UNCERTAIN`) ou `offer.date_verified.rejected` (`MISMATCH` / date expirée).
- **Gestion des avis vérifiés :** Permet au client de laisser une note (1 à 5 étoiles) et un commentaire **uniquement** s'il a réellement retiré son panier (`reservation.picked_up`). Publie `review.created` puis `shop.rating_updated`.
- **Gestion des signalements :** Enregistre les signalements clients avec motif et preuves.
- **Suspension :** automatique dès que **5 clients distincts** ont un signalement `OPEN` (`REPORT_SUSPENSION_THRESHOLD`, défaut 5), ou manuelle par un administrateur. Les deux chemins publient `merchant.suspended`.
- **Validation des pièces légales :** Endpoints réservés à l'admin pour approuver ou rejeter les commerçants (`merchant.approved` / `merchant.rejected`), et pour suspendre ou réactiver un compte (`merchant.reactivated`, `user.suspended`, `user.reactivated`).

---

## 📡 Événements RabbitMQ (Exchange `forsa.events`, type `topic`)

Enveloppe : `eventId` (UUID v4), `type` (= routing key), `occurredAt` (ISO 8601), `payload` (= `data`). Les payloads exacts sont documentés dans `docs/events.md`.

- **Émis :**
  - `merchant.approved` → `POST /api/admin/merchants/:id/approve`.
  - `merchant.rejected` → `POST /api/admin/merchants/:id/reject`.
  - `merchant.suspended` → seuil automatique de signalements distincts ou suspension admin.
  - `merchant.reactivated` → `POST /api/admin/accounts/:id/reactivate` (dossier boutique).
  - `user.suspended` / `user.reactivated` → comptes sans dossier commerçant.
  - `review.created` → `POST /api/reviews` (avis vérifié après retrait).
  - `shop.rating_updated` → recalcul de la note (création ou suppression d'avis).
  - `offer.date_verified` → OCR `MATCH` ou approbation admin.
  - `offer.date_verified.rejected` → OCR `MISMATCH`/`EXPIRED_DATE` ou refus admin.
  - `offer.manual_review` → OCR `UNCERTAIN`, placé en file de modération manuelle.
- **Consommés :**
  - `merchant.submitted`, `shop.created`, `shop.documents_uploaded` (MS1) → `q.ms4-trust.merchants` : upsert du dossier `VerificationRequest`.
  - `offer.needs_verification` (MS2) → `q.ms4-trust.ocr` : worker OCR en tâche de fond.
  - `reservation.created`, `reservation.picked_up` (MS3) → `q.ms4-trust.reservations` : éligibilité avis/signalement.

L'idempotence est assurée par `ProcessedEvent.eventId` (contrainte unique).

---

## 📦 Bibliothèque partagée `@forsa/common`
```typescript
import { requireAuth, requireRole, RabbitMQClient, ConsulRegistry, errorHandler } from '@forsa/common';
```
*(Utiliser `requireRole('ADMIN')` pour protéger les routes de validation des pièces justificatives).*
