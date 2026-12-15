# FORSA — Backend blockers found by the Django frontend audit

**Date:** 14 December 2026
**Prepared by:** Django frontend migration work (read-only audit)
**Audience:** owners of MS1 (accounts), MS2 (catalogue), MS3 (reservations), MS4 (trust)
**Status:** nothing was modified in `services/`, `packages/` or `frontend/`. This
document only reports evidence and expected fixes.

These four issues were found by reading the real source code. They are **not**
frontend bugs and must not be worked around with fake data: until they are
resolved, the related screens will show an honest "unavailable" or "not
eligible" state.

| ID | Problem | Services | Blocks |
|---|---|---|---|
| **B2** | MS2's live event flow never creates its `shop_snapshots` rows (only the demo seed does) | MS2 (+ MS1 event) | creating/managing offers, merchant dashboard |
| **B3** | JWT claims issued by MS1 do not match what MS2 reads | MS1 + MS2 | every merchant write in MS2 (403) |
| **B8** | Shop status vocabularies differ (`APPROVED` vs `ACTIVE`) | MS1 + MS2 | offer creation even after B2 is fixed |
| **B9** | Review eligibility depends on MS3 events that never happen | MS3 + MS4 | customer reviews, shop ratings |

---

## B2 — MS2's live event flow never populates `shop_snapshots`

**Symptom**

- `POST /api/offers` → `403 { "error": { "message": "You do not own this shop." } }`
  once a real (non-seeded) shop is approved, because no snapshot exists for it.
- `GET /api/merchant/dashboard` and `GET /api/offers/mine` do **not** return an
  empty list today. Because the access token has no `merchantId` claim (see
  B3), `req.user.merchantId` is `undefined`; Prisma drops an `undefined` filter,
  so `findMany({ where: { merchant_id: undefined } })` returns **every**
  merchant's rows (`merchantController.ts:60`, `offerController.ts:199-209`).
  This is a potential cross-merchant data exposure caused by B3, not by B2.
- Without the demo seed, a freshly approved merchant's shop never appears, and
  the public catalogue only shows offers that were inserted manually.

**Evidence**

- `services/ms2-catalogue/prisma/schema.prisma` — `model ShopSnapshot` is the
  local replica used by offer creation (`offerController.ts:238`) and by the
  merchant dashboard (`merchantController.ts:60`).
- `services/ms2-catalogue/prisma/seed.ts:36` — the **demo seed only** upserts a
  single `shopSnapshot` (`shop-demo-…`) and two demo offers. In
  `services/ms2-catalogue/src/` there is **no** `shopSnapshot.create` /
  `upsert` / `createMany`; only `findUnique`, `findMany` and `update` are used.
  So the live/event path never creates a row.
- `services/ms2-catalogue/src/messaging/consumers.ts:19-53` — the handler on
  queue `ms2.merchant.events` only branches on `merchant.suspended` and
  `merchant.reactivated`. The queue itself is bound to four event types
  (`merchant.approved`, `merchant.rejected`, `merchant.suspended`,
  `merchant.reactivated` — `connection.ts:49`), so `merchant.approved` and
  `merchant.rejected` are received and ignored. It never creates the shop
  replica.
- `consumers.ts:61` — `shopSnapshot.update()` on `shop.rating_updated` throws
  `P2025` for any shop that is not in the table (i.e. every non-seeded shop);
  the error is logged and the event is sent to the DLQ.

**Expected fix (owner: MS2, with MS1 for the event contract)**

On the first event that announces a shop (for example `merchant.approved`, or a
dedicated `shop.created` / `shop.updated` event emitted by MS1), upsert:

```ts
{
  id: shopId,               // MS1 Shop.id
  merchant_id: userId,      // MS1 Shop.userId — see B3 for the claim name
  name, address, latitude, longitude,
  status: 'ACTIVE'          // mapping from MS1 status — see B8
}
```

Decide and document which event is authoritative, then add it to
`docs/events.md`.

**How to verify**

1. Approve a merchant through MS4 (`POST /api/admin/merchants/:id/approve`).
2. `GET /api/merchant/dashboard` with that merchant's token → the shop appears.
3. `POST /api/offers` with a valid payload → `201`.

---

## B3 — JWT claim mismatch between MS1 and MS2

**Symptom**

- Every merchant write in MS2 returns `403`:
  - `"Email address must be verified to perform this action."`
  - `"Your merchant account must be approved to perform this action."`
  - `"You do not own this shop."` (even for the real owner)

**Evidence**

MS1 signs the access token with (`services/ms1-accounts/src/services/jwt.service.ts`,
`TokenPayload`; built in `auth.controller.ts:132-137` and `:198-203`):

```ts
{ sub, email, role, fullName, shopId? }
```

MS2 expects (`services/ms2-catalogue/src/types/index.ts`, `JwtPayload`):

```ts
{ sub, merchantId, role, email, emailVerified, merchantStatus }
```

Consequences:

- `services/ms2-catalogue/src/middleware/authorize.ts` — `requireEmailVerified`
  reads `user.emailVerified` → `undefined` → **always 403**.
- same file — `requireApprovedMerchant` reads `user.merchantStatus` → `undefined`
  → **always 403**.
- `services/ms2-catalogue/src/controllers/offerController.ts:239` —
  `shop.merchant_id !== req.user.merchantId` where `merchantId` is `undefined`
  → **always 403**.
- `offerController.ts:265` stores `merchant_id: req.user.merchantId`.
- **Potential cross-merchant data exposure:** `GET /api/merchant/dashboard`
  (`merchantController.ts:60`) and `GET /api/offers/mine`
  (`offerController.ts:203,209`) filter with `merchant_id: undefined`. Prisma
  treats `undefined` as "no filter", so both endpoints currently return **all
  merchants'** shops and offers to any authenticated `MERCHANT`. Neither route
  applies `requireEmailVerified` / `requireApprovedMerchant` (only
  `authenticate` + `requireRole('MERCHANT')` in `merchantRoutes.ts` and
  `offerRoutes.ts:24-28`). This must be fixed together with the contract
  decision above.

**Expected fix (owner: MS1 + MS2, contract decision)**

Either:

1. **MS1 adds the claims MS2 needs** to the access token — for example
   `emailVerified`, `merchantStatus` (= shop status) and `merchantId`
   (the shop owner id), re-issued on refresh so the values stay fresh; or
2. **MS2 stops relying on absent claims** — use `sub` for ownership, `shopId`
   for the shop, and verify the email/approval state against its own
   `shop_snapshots` replica (which B2 must populate anyway).

Option 2 keeps the token small and avoids stale claims; either way the decision
must be recorded in `docs/decisions.md` and implemented consistently in MS1,
MS2 and MS4 (`@forsa/common` `UserPayload` already declares `emailVerified`,
`phoneVerified`, `shopStatus`).

**How to verify**

Log in as a merchant, decode the access token, and confirm that every claim
read by `authorize.ts` exists and has the expected value.

---

## B8 — Shop status vocabularies differ between MS1 and MS2

**Symptom**

After B2 is fixed, an **approved** shop can still be rejected with
`403 "This shop is not active."`

**Evidence**

- MS1 `services/ms1-accounts/prisma/schema.prisma` — `ShopStatus`:
  `PENDING | APPROVED | REJECTED | SUSPENDED`
- MS2 `services/ms2-catalogue/prisma/schema.prisma` — `ShopStatus`:
  `ACTIVE | SUSPENDED | CLOSED`
- `services/ms2-catalogue/src/controllers/offerController.ts:243` —
  `if (shop.status !== 'ACTIVE') → 403`

There is currently **no mapping** between the two vocabularies anywhere.

**Expected fix (owner: MS2, agreed with MS1)**

Map explicitly when building/updating `ShopSnapshot`:

| MS1 shop status | MS2 snapshot status |
|---|---|
| `APPROVED` | `ACTIVE` |
| `SUSPENDED` | `SUSPENDED` |
| `PENDING`, `REJECTED`, missing | `CLOSED` |

Document the mapping in `docs/decisions.md`; do not silently rename one enum.

**How to verify**

Set the shop to `APPROVED` in MS1, check `shop_snapshots.status = 'ACTIVE'`,
then create an offer.

---

## B9 — Review eligibility depends on MS3 events

**Symptom**

- For any real reservation flow, `GET /api/reviews/eligibility?shopId=…` reports
  "not eligible".
- `POST /api/reviews` is rejected for every customer who did not come from the
  demo seed.
- Shop ratings never move from live activity (`shop.rating_updated` is never
  published by a real pickup).

**Evidence**

- `services/ms4-trust/prisma/schema.prisma` — `model EligibleReservation`.
- `services/ms4-trust/src/messaging/handlers.ts:281` — `handleReservationEvent`
  upserts eligibility rows from reservation events; `reservation.picked_up`
  maps to `PICKED_UP` (`handlers.ts:52`, subscription at `:485`).
- `services/ms3-reservations/` contains **only `README.md`** — no service, no
  publisher, no events.
- `services/ms4-trust/prisma/seed.ts` **does** insert demo data: two
  `eligibleReservation.upsert(...)` blocks (`:99`, `:137`, both `PICKED_UP`),
  one demo `review` (`:153`, rating 5) and one `shopRating` (`:167`,
  `averageRating: 5.0`, `totalReviews: 1`) for `s-1`.

So eligibility exists **only** for seeded demo accounts/shops. The live event
flow can never fill the table while MS3 is absent.

**Expected fix (owner: MS3, with MS4)**

Deliver MS3's reservation lifecycle (at minimum `reservation.created`,
`reservation.picked_up`, `reservation.cancelled/expired`) so MS4 receives the
events it already handles.

If a demo needs reviews before MS3 exists, the only acceptable option is a
**documented, manually-approved seed** of `EligibleReservation` rows for test
accounts — never a frontend mock. MS4's own demo seed (above) follows that rule;
any extra demo data must be documented the same way.

**How to verify**

- After `npm run db:seed`, the seeded shop `s-1` already returns `true` from
  `GET /api/reviews/eligibility?shopId=s-1` — this is **seed data**, not live
  eligibility.
- For live integration: complete a pickup in MS3, then
  `GET /api/reviews/eligibility?shopId=…` returns `true` and `POST /api/reviews`
  returns `201`.

---

## Related context (not part of B2/B3/B8/B9)

These were also noticed and are listed so nobody is surprised:

- **MS2 cannot boot without `MS1_JWT_PUBLIC_KEY`** (`ms2/config/env.ts:25`), and
  `services/ms1-accounts/keys/` currently contains only `public.pem`. Without a
  private key file, MS1 generates a new key pair on each start, so tokens become
  unverifiable by MS2/MS4 after a restart. Local configuration fix, not a code
  change.
- **No shop listing API**: MS1 exposes only `GET /api/shops/:id`, and MS2's
  offer search has no `shopId` filter. A "all shops" or "shop offers" screen
  cannot be built from documented endpoints yet.
- **Traefik routing**: the root `docker-compose.yml` only declares routes for
  MS2 (`/api/offers`, `/api/categories`, `/api/merchant`, `/media`). MS1/MS3/MS4
  rely on Consul registration, which is not verified. The Django frontend uses
  direct ports (`3001/3002/3004`) until that is confirmed.

---

## What the Django frontend does until these are fixed

- Shows explicit "en attente" badges and explanatory pages for MS3/MS5 areas.
- Never fabricates offers, shops, reviews or reservations.
- Displays the real backend error message when a call fails.
- Merchant write screens stay behind a clearly labelled "blocked" state.
