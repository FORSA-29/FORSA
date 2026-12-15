# FORSA — Déploiement séparé : frontend seul + backend seul (1 serveur, MS isolés)

```
Navigateur
   │  https://app.<domaine>            ┌─ Vercel (frontend SEUL, statique)
   │    /api/... relayé par rewrites ──▶│
   ▼                                    │
https://api.<domaine>  ────────────────┘
   │
   ▼  Serveur BACKEND seul (1 VPS) : Traefik HTTPS, puis par chemin d'API :
   MS1 Comptes (DB Supabase) · MS2 Catalogue (sa DB) · MS3 Réservations (sa DB)
   MS4 Trust (sa DB) · MS5 Notifications (sa DB Postgres) · Consul/RabbitMQ internes
```

Chaque MS est **seul dans son conteneur**, avec **sa propre database**.
Le frontend et l’API restent sous le **même domaine racine** (`app.` + `api.`)
→ les cookies `HttpOnly` (`SameSite=Lax/Strict`) continuent de fonctionner.

## A. Frontend SEUL sur Vercel

1. Crée un compte sur [vercel.com](https://vercel.com), **New Project** →
   importe le dépôt GitHub `Lydia-Mokrani/FORSA`, branche **`devops`**.
2. Réglages du projet :
   - **Root Directory** : `frontend`
   - **Framework** : Vite (détecté automatiquement)
   - Build/Output : valeurs par défaut (`npm run build` → `dist`)
3. Dans `frontend/vercel.json`, remplace `api.forsa.example.com` par ton vrai
   sous-domaine API (ex. `api.forsa.dz`), puis committe sur `devops`.
   (Les rewrites envoient `/api/*` et `/media/*` vers le serveur backend ;
   le navigateur voit une seule origine → login et cookies OK.)
4. **Environment Variables** (Settings → Environment Variables) : ajoute
   `VITE_GOOGLE_CLIENT_ID` avec la même valeur que dans `frontend\.env` de ton PC.
5. **Custom Domain** : ajoute `app.<ton-domaine>` puis crée chez ton registrar
   le CNAME demandé vers Vercel.
6. Deploy. Le site répond sur `https://app.<ton-domaine>`.

> Sans domaine personnalisé (domaine `*.vercel.app`), le login cassera après
> un F5 (cookies SameSite) : le domaine propre est obligatoire pour cette architecture.

## B. Serveur BACKEND seul (1 VPS)

Prérequis : VPS Ubuntu 2 vCPU / 4 Go, Docker installé (voir `DEPLOY-VPS.md` §2),
DNS **A `api.<domaine>` → IP du VPS** déjà en place.

```bash
git clone -b devops https://github.com/Lydia-Mokrani/FORSA.git /opt/forsa
cd /opt/forsa
```

Copie en privé tes `.env` (dossier `FORSA-FINAL` sur ton PC) :
`infra\.env`, `infra\nodes\.env`, `services/ms1-accounts/.env`,
`services/ms4-trust-django/.env`, `services/ms5-notifications/.env`.
Dans `infra\.env`, mets de vraies valeurs pour `ACME_EMAIL` (et `DOMAIN`).
`MS1_DATABASE_URL` y pointe sur Supabase ; MS2/MS3/MS4/MS5 ont chacun leur
Postgres (MS5 via `node-ms5-prod.yml`, mot de passe généré : `MS5_POSTGRES_PASSWORD`).

```bash
sudo ufw allow 22,80,443/tcp && sudo ufw enable
cd infra/nodes
docker network create forsa-network
docker compose -f node-infra-backend.yml up -d --build   # Traefik HTTPS api. + Consul + RabbitMQ
docker compose -f node-ms1.yml           up -d --build   # Comptes (DB Supabase)
docker compose -f node-ms2.yml           up -d --build   # Catalogue + DB ms2_catalogue
docker compose -f node-ms3.yml           up -d --build   # Réservations + DB ms3_reservations
docker compose -f node-ms4.yml           up -d --build   # Trust + DB forsa_trust
docker compose -f node-ms5-prod.yml      up -d --build   # Notifications + DB ms5_notifications
docker ps   # tout "Up" ; MS* "healthy"
curl -I https://api.<ton-domaine>/api/users/me   # -> 401 (normal, anonyme)
```

Le frontend n’a **aucun conteneur** sur ce serveur : Vercel le sert seul,
et ses rewrites appellent `https://api.<ton-domaine>/api/...` ci-dessus.

## C. Vérification complète

1. Ouvre `https://app.<ton-domaine>` → connecte-toi
   (`admin@forsa.dz` / `Admin1234!` ou `client1@forsa.dz` / `Forsa2026!`).
2. F5 : la session reste (cookie refresh envoyé car même domaine racine).
3. Bot Telegram `@forsa_auth_bot` : `/start` répond (MS5, 1 seul exemplaire).
4. Avis : ouvrir deux articles du même commerçant → chacun n’a que ses avis.

## D. Mises à jour

- **Backend** : `git pull origin devops` sur le VPS, puis
  `docker compose -f node-msX.yml up -d --build` pour le service modifié.
- **Frontend** : simple `git push` sur `devops` → Vercel redéploie tout seul.
