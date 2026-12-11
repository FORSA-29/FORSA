# Audit de sécurité — MS1 (Accounts & Shops) et SPA

**Date** : 2026-12-11
**Périmètre** : `services/ms1-accounts` (Django/DRF) et `frontend/` (SPA React)
**Branche** : `feature/ms1-accounts`

## Synthèse

L'audit a couvert l'authentification (mot de passe, Telegram OTP, Google), la gestion de
session (JWT RS256 / refresh), l'isolation des défis (`AuthChallenge`), les autorisations,
les uploads, la configuration Django, les en-têtes HTTP et les flux frontend (profil,
changement d'e-mail / mot de passe, déconnexion, boutons retour).

**23 tests Django passent**, le **build frontend** (`tsc -b && vite build`) et les
**53 tests frontend** passent, et `manage.py check --deploy` (avec `DJANGO_ENV=production`)
ne remonte **aucune erreur** (3 avertissements optionnels `security.W005`, `W008`, `W021`
documentés ci-dessous pour l'architecture derrière Traefik/Consul).

## Vulnérabilités corrigées

| # | Gravité | Vulnérabilité | Correctif |
|---|---------|---------------|-----------|
| 1 | **Critique** | `POST /auth/register` pouvait prendre le contrôle d'un compte existant sans mot de passe (créé via Telegram/Google) en réinitialisant son mot de passe, sans preuve de possession de l'e-mail. | Refus systématique (409) si l'e-mail existe déjà ; plus aucune écriture de mot de passe sur un compte existant. Test : `test_register_cannot_take_over_existing_passwordless_account`. |
| 2 | **Critique** | `verify_auth_challenge` ne vérifiait ni le `purpose` ni le `user_id` du défi : un défi `LOGIN` pouvait servir sur `POST /users/me/phone/change/verify` et un défi `CONFIRM_SENSITIVE` ou `CHANGE_PHONE` sur `POST /auth/telegram/verify`. | Vérification stricte de `expected_purpose`, `allowed_purposes` et `expected_user_id` dans `authentication/services_challenge.py`, appliquée à `PhoneChangeVerifyView` et `TelegramVerifyView`. Tests : `test_phone_change_verify_rejects_wrong_purpose_or_other_user_challenge`, `test_telegram_verify_rejects_confirm_sensitive_and_spoofed_headers_and_email_overwrite`. |
| 3 | **Élevée** | `POST /auth/telegram/verify` lisait `X-Telegram-User-Id` et `X-Telegram-Chat-Id` depuis les en-têtes HTTP non authentifiés lors d'une récupération (`RECOVER_PHONE`), permettant l'usurpation d'identifiant Telegram. | Suppression de la lecture de ces en-têtes HTTP dans `TelegramVerifyView` (`None, None`) ; ces identifiants ne proviennent que du consommateur RabbitMQ de confiance (`telegram.contact.received`). |
| 4 | **Élevée** | `GoogleAuthView` bloquait les comptes `SUSPENDED` mais pas les comptes `DELETED` lors d'une reconnexion Google. | Blocage unifié sur `user.status in {"SUSPENDED", "DELETED"}` et vérification de `iss` (`accounts.google.com` / `https://accounts.google.com`). |
| 5 | **Élevée** | Aucune limitation des tentatives de connexion (brute force), la limitation mémoire n'étant active qu'en `DEBUG`. | Nouveau module `ops/ratelimit.py` (fenêtre glissante, thread-safe) appliqué à `/auth/login` (20/IP et 10/e-mail par 5 min), `/auth/register`, `/auth/telegram/*`, `/auth/verify-email*`, `/auth/recovery/*`, `/auth/google`, changement de téléphone. |
| 6 | **Élevée** | `SECRET_KEY` non contrôlée : repli silencieux sur une valeur de développement même en production. | `SECRET_KEY` obligatoire en production (fail-fast au démarrage) ; valeur aléatoire ajoutée à `infra/.env` et documentée dans les `.env.example`. |
| 7 | **Élevée** | `DATABASE_URL` absente : repli silencieux sur SQLite. | Fail-fast en production si `DATABASE_URL` est absent (hors `USE_SQLITE` explicite). |
| 8 | **Élevée** | `CORS_ALLOW_ALL_ORIGINS = True` et `ALLOWED_HOSTS = ["*"]` en toutes circonstances. | Valeurs sûres par défaut : CORS ouvert uniquement en `DEBUG`, `ALLOWED_HOSTS` locaux par défaut, listes explicites en production (`CORS_ALLOWED_ORIGINS`, `ALLOWED_HOSTS`). |
| 9 | **Élevée** | `PUT /api/users/me/password` ne vérifiait le mot de passe actuel que s'il était fourni : un access token volé suffisait à changer le mot de passe. | Mot de passe actuel **obligatoire** dès qu'un mot de passe utilisable existe, refus si identique au nouveau, robustesse minimale imposée. Test : `test_password_change_requires_current_password`. |
| 10 | **Élevée** | `POST /api/users/me/email/change` ne vérifiait le mot de passe actuel que s'il était fourni (détournement de compte via un e-mail contrôlé par l'attaquant). | Mot de passe actuel obligatoire dès qu'un mot de passe existe. Test : `test_email_change_requires_current_password`. |
| 11 | **Élevée** | `PUT /api/users/me` permettait de modifier librement l'e-mail (le frontend l'utilisait pour le changement). | L'e-mail n'est plus modifiable directement : un e-mail déjà défini passe obligatoirement par `/me/email/change` (mot de passe + OTP). Seul un compte **sans e-mail** (Telegram/Google) peut enregistrer une adresse en attente, avec code de vérification. Tests : `test_profile_update_rejects_direct_email_change`, `test_profile_update_allows_pending_email_for_passwordless_account`. |
| 12 | **Moyenne** | `POST /auth/telegram/verify` écrasait directement `user.email` et effaçait `email_verified_at` sans vérification si un e-mail était envoyé à la connexion. | Interdiction d'écraser un e-mail existant ; pour un compte sans e-mail, passage par `pending_email` + vérification OTP. |
| 13 | **Moyenne** | Aucune règle de robustesse des mots de passe (6 caractères acceptés). | `ops/passwords.py` : 8 à 128 caractères, au moins une lettre et un chiffre, appliqué à l'inscription et au changement de mot de passe. |
| 14 | **Moyenne** | Aucun réglage de sécurité HTTP/cookies pour la production. | `SECURE_PROXY_SSL_HEADER`, `SESSION_COOKIE_SECURE`, `SESSION_COOKIE_HTTPONLY`, `CSRF_COOKIE_SECURE`, `SECURE_HSTS_SECONDS`, `SECURE_CONTENT_TYPE_NOSNIFF`, `SECURE_REFERRER_POLICY`, `X_FRAME_OPTIONS` + `XFrameOptionsMiddleware`, `DATA_UPLOAD_MAX_NUMBER_FIELDS`. |
| 15 | **Moyenne** | `client_ip()` faisait confiance aveuglément au **premier** maillon de `X-Forwarded-For` (usurpable). | Lecture uniquement si `TRUST_PROXY_HEADERS=true`, prise du **dernier** maillon (proxy de confiance) et validation via `ipaddress`. Activé dans `node-ms1.yml` derrière Traefik. |
| 16 | **Moyenne** | `GoogleAuthView` et `SocialLinkGoogleView` acceptaient un jeton Google dont l'e-mail n'était pas vérifié. | `email_verified` obligatoire (connexion et liaison de compte Google). |
| 17 | **Moyenne** | La permission DRF par défaut était `AllowAny` : toute nouvelle vue sans `permission_classes` devenait publique. | Défaut passé à `IsAuthenticated` ; les endpoints publics déclarent explicitement `AllowAny`. |
| 18 | **Moyenne** | `DELETE /api/auth/sessions/<id>` et `GET /api/shops/<id>/documents/<filename>` levaient une erreur 500 `ValidationError` sur identifiant non-UUID. | Validation UUID explicite (400) sur `RevokeSessionView` et garde UUID avant requête `id=` dans `AdminDocumentDownloadView` (retourne 404 proprement sur nom de fichier manquant). Tests : `test_revoke_session_rejects_malformed_uuid`, `test_admin_document_download_non_uuid_filename_returns_404`. |
| 19 | **Moyenne** | La déconnexion dans `ProfilePage.tsx` ne révoquait pas le refresh token côté serveur (`POST /api/auth/logout`). | `handleLogout` appelle désormais `logout()` (`authService.ts`) pour révoquer la session serveur et purger le cache local. |
| 20 | **Faible** | Comparaisons de codes OTP non constantes en temps (e-mail/récupération). | `constant_time_compare` (HMAC) pour tous les codes. |
| 21 | **Faible** | `GET /auth/telegram/challenges/<id>` exposait `autoCode` hors développement. | Exposition limitée aux environnements de dev/test (`EXPOSE_DEV_OTP`, jamais en production). |
| 22 | **Faible** | `Content-Disposition` construit avec le nom de fichier d'origine (injection d'en-tête possible) ; `URLValidator` autorisait `ftp://` sur `logoUrl` ; taille avatar non re-vérifiée après `read()`. | Nom assaini (caractères autorisés, longueur limitée) ; `URLValidator(schemes=["http", "https"])` ; contrôle de taille post-lecture dans `AvatarUploadView`. |
| 23 | **Faible** | Énumération d'e-mails par différence de temps de réponse au login. | Hachage factice exécuté lorsque l'e-mail est inconnu. |
| 24 | **Faible** | Routes frontend `/merchant/status`, `/merchant/documents`, `/merchant/documents/resubmit` accessibles sans session. | Enveloppées dans `RequireRole`. |
| 25 | **Faible** | `rel="noreferrer"` seul sur un lien Telegram `target="_blank"`. | `rel="noopener noreferrer"`. |
| 26 | **Faible** | Le changement de mot de passe dans `SecuritySettingsPage` appelait `PUT /me` avec `password` (ignoré côté backend). | Appel corrigé vers `PUT /me/password` avec mot de passe actuel. |
| 27 | **Faible** | Modales/pages d'e-mail (`ChangeEmailModal`, `ChangeEmailPage`, `MerchantChangeEmailPage`) et `ProfilePage` envoyaient `PUT /me` sans mot de passe ou n'affichaient pas `error.message`. | Passage à `POST /me/email/change` avec mot de passe actuel, retrait de `email` dans `ProfilePage`/`EditProfileModal`, extraction uniforme `data?.error?.message || data?.message`, et mise à jour de l'access token dans `switchUserMode`. |

## Vérifications

```text
services/ms1-accounts : python manage.py test        -> 23 tests OK
frontend              : npm test -- --run           -> 53 tests OK
frontend              : npm run build               -> OK (tsc -b && vite build)
services/ms1-accounts : manage.py check --deploy     -> 0 erreur, 3 avertissements (W005, W008, W021)
```

Précision sur `manage.py check --deploy` (`DJANGO_ENV=production`) :

- **`security.W008` (`SECURE_SSL_REDIRECT = False`)** : intentionnel derrière Traefik, qui termine le TLS et redirige HTTP → HTTPS en amont, tandis que Consul interroge `/health` en HTTP local (une redirection 301 casserait le healthcheck). Activables par variable d'environnement (`SECURE_SSL_REDIRECT=true`).
- **`security.W005` (`SECURE_HSTS_INCLUDE_SUBDOMAINS = False`)** et **`security.W021` (`SECURE_HSTS_PRELOAD = False`)** : laissés configurables via `.env` pour ne pas imposer HSTS à d'éventuels sous-domaines non HTTPS ou figer le domaine dans la liste preload avant mise en production définitive.

## Configuration de production requise

Variables à définir (voir `infra/.env.example`) :

- `SECRET_KEY` (longue valeur aléatoire, jamais la valeur de développement)
- `DATABASE_URL` PostgreSQL
- `ALLOWED_HOSTS` (domaines exposés par Traefik)
- `CORS_ALLOWED_ORIGINS` (origines exactes de la SPA)
- `TRUST_PROXY_HEADERS=true` derrière Traefik
- `JWT_PRIVATE_KEY` / `JWT_PUBLIC_KEY`
- `TELEGRAM_BOT_USERNAME`, `INTERNAL_API_KEY`

Le démarrage échoue volontairement si l'une des valeurs critiques manque.

## Risques résiduels et recommandations

1. **Tokens dans `localStorage`** (access + refresh) : vulnérables à une XSS. Aucun sink XSS
   (`dangerouslySetInnerHTML`, `innerHTML`, `eval`) n'a été trouvé dans la SPA, mais la
   cible recommandée est un **refresh token en cookie `HttpOnly; Secure; SameSite=Strict`** et
   un access token gardé en mémoire uniquement.
2. **Rate limiting en mémoire** : la limite est par processus ; avec 2 instances MS1, la limite
   effective est doublée. Pour une limite globale stricte, brancher un backend Redis/DB.
3. **HSTS/redirection HTTPS** : gérés par Traefik en amont ; activer `SECURE_HSTS_INCLUDE_SUBDOMAINS`
   et `SECURE_HSTS_PRELOAD` uniquement une fois tous les sous-domaines servis en HTTPS.
4. **`registryNumber`** est exposé par la fiche boutique publique : à masquer si cette donnée
   est considérée sensible.
5. **X-Forwarded-For** : ne jamais exposer MS1 directement sur Internet ; garder
   `TRUST_PROXY_HEADERS=false` si aucun proxy de confiance n'est devant le service.
6. **Défense en profondeur** : ajouter un audit automatisé (`pip-audit`, `npm audit`) en CI
   et un test de non-régression sur les routes publiques.
