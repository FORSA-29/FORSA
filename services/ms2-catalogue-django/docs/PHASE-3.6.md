# Phase 3.6 — RS256 JWT Authentication & Permissions (`ms2-catalogue-django`)

## 1. Overview

Phase 3.6 wires real asymmetric **RS256** JWT verification issued by **MS1 (Accounts & Shops)** into Django REST Framework while preserving existing public catalogue access, merchant ownership checks, and `X-Internal-Api-Key` internal stock protection.

MS2 **never** issues or signs user tokens — it only verifies signatures with MS1's RSA public key.

---

## 2. MS1 Public Key Loading & Caching (`common/auth.py`)

Matches `services/ms2-catalogue/src/middleware/auth.ts`:
- Reads `MS1_PUBLIC_KEY_URL` (default `http://localhost:3001/api/auth/public-key` in debug; required alongside/or `MS1_JWT_PUBLIC_KEY` in production when `DEBUG=False`).
- Supports static PEM fallback via `MS1_JWT_PUBLIC_KEY` (and legacy alias `JWT_PUBLIC_KEY`) with `\\n` newline normalization.
- **Single-flight + cooldown cache (`KEY_REFRESH_COOLDOWN_MS`, default `60000` ms)**: concurrent requests missing a key coalesce on a single HTTP fetch; attempt timestamp is recorded before fetching so outages never stampede MS1.
- **Key rotation**: if `RS256` signature verification fails (`InvalidSignatureError`), MS2 attempts one key refresh (honoring cooldown) and retries decoding once if a rotated key was fetched.
- **Outage safety**: if neither a cached/fetched key nor a PEM fallback is available, returns HTTP `503` with `{"error": {"code": "AUTH_KEY_UNAVAILABLE", "message": "Authentication service temporarily unavailable"}}` and `Retry-After: 30`.
- **Health probe integration**: `/health` and `/health/ready` report `"authKey": "loaded"` or `"missing"` via `has_ms1_public_key()`.

---

## 3. JWT Verification & Claim Contract

`MS1JWTAuthentication` (`common.auth.MS1JWTAuthentication`) inspects `Authorization: Bearer <token>`:
- Algorithm pinned strictly to **`RS256`** (both header check and `jwt.decode(..., algorithms=["RS256"])`). Rejects `HS256` and `none`.
- Validates `exp`, `nbf`, `iss == JWT_ISSUER` (`forsa-ms1-accounts`), and required presence of `exp`, `iss`, `sub`.
- Parses claims strictly *after* signature verification via `validate_ms1_claims()`:
  - `sub` (non-empty string)
  - `role` (`CUSTOMER` | `MERCHANT` | `ADMIN`)
  - `emailVerified` (`bool`)
  - `merchantStatus` (`PENDING` | `APPROVED` | `SUSPENDED` | `None`)
  - `shopId` (non-empty string strictly required when `role == "MERCHANT"`)

---

## 4. Route Protection Matrix

| Endpoint(s) | Classification | Enforcement |
| --- | --- | --- |
| `GET /health`, `GET /health/live`, `GET /health/ready`, `GET /media/<path>` | Public | No authentication (`AllowAny`) |
| `GET /api/categories`, `GET /api/offers`, `GET /api/offers/<id>` | Public | `authentication_classes` / `authenticators` cleared on `GET` |
| `GET /api/offers/mine`, `GET /api/merchant/dashboard` | Merchant-only (Read) | `MS1JWTAuthentication` + `require_merchant_read` (`role == MERCHANT`, `sub`) |
| `POST /api/offers`, `PATCH/DELETE /api/offers/<id>`, `/photos`, `/date-photo`, `/submit`, `/withdraw`, `/stock-adjustment` | Merchant-only (Write) | `MS1JWTAuthentication` + `require_merchant_write` (`MERCHANT`, `emailVerified`, `merchantStatus == APPROVED`, ownership/shop match) |
| `POST /internal/offers/<id>/reserve`, `/release`, `/pickup` | Internal API-key protected | `authentication_classes = ()` + `require_internal_key` (`X-Internal-Api-Key`, constant-time) |
