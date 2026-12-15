# FORSA — Code final prêt pour la démo (VS Code + Docker)

Ce dossier contient **le code final complet** (branche `feat/ms5-devops-integration`,
dernier commit `f1cfa80`) avec **tous les fichiers `.env` réels déjà placés** — rien à configurer.

## Lancer le projet (le plus simple)

Double-cliquer sur **`LANCER-FORSA.bat`** à la racine de ce dossier.
Il démarre tout dans l’ordre : réseau Docker → Consul/RabbitMQ/Traefik → MS1 → MS2 → MS3 → MS4 → MS5 → Frontend.

Au premier lancement, la construction des images prend quelques minutes. Ensuite :

- **Site : http://localhost:8081**
- Bot Telegram : **@forsa_auth_bot** → envoyer `/start`

## Lancer avec VS Code (façon démo devant le prof)

1. Ouvrir ce dossier `FORSA-FINAL` dans VS Code.
2. Terminal → lancer les commandes (même ordre que le `.bat`) :

```powershell
cd infra\nodes
docker network create forsa-network   # seulement si erreur "network not found" ensuite
docker compose -f node-infra.yml  up -d --build
docker compose -f node-ms1.yml    up -d --build
docker compose -f node-ms2.yml    up -d --build
docker compose -f node-ms3.yml    up -d --build
docker rm -f forsa-ms4-trust forsa-ms4-consumers   # anciens conteneurs manuels éventuels
docker compose -f node-ms4.yml    up -d --build
docker rm -f forsa-ms5-notifications
docker compose -f node-ms5.yml    up -d --build
docker compose -f node-frontend.yml up -d --build
docker ps   # vérifier que tout est "Up / healthy"
```

Alternative "dev" pour le frontend (hot-reload pendant la démo) :

```powershell
cd frontend
npm run dev    # puis http://localhost:5173
```

## Comptes de démonstration

| Rôle     | Email               | Mot de passe   |
|----------|---------------------|----------------|
| Admin    | admin@forsa.dz      | Admin1234!     |
| Client   | client1@forsa.dz    | Forsa2026!     |
| Marchand | elbaraka@forsa.dz   | Forsa2026!     |

## Les fichiers `.env` (déjà en place, ne pas pousser sur GitHub)

- `infra\.env` et `infra\nodes\.env` : configuration complète et fusionnée (bases PostgreSQL,
  clés JWT MS1, RabbitMQ, Telegram, Gmail SMTP de MS5…) — **63 variables**, vérifiées.
- `services\ms1-accounts\.env`, `services\ms4-trust-django\.env`,
  `services\ms5-notifications\.env`, `frontend\.env` : config propre à chaque service.
- Tous les `.env` sont ignorés par Git (`.gitignore`) : ce dossier peut être versionné sans fuiter de secrets.

## Ce qui est inclus dans ce code final

- **Sécurité** : sessions en cookies `HttpOnly` (plus aucun token dans le `localStorage`),
  protection CSRF (`OriginGuard`), en-têtes de sécurité, CORS verrouillé — MS1 à MS4.
- **Avis par article** : sur une page produit, seuls les avis de *cet* article s’affichent ;
  chaque article retiré peut être commenté séparément, même chez le même commerçant.
- **OCR des dates** de péremption (MS4) et vérification des dossiers marchands.
- **MS5 notifications** : bot Telegram `@forsa_auth_bot` fonctionnel (`/start` répond),
  emails Gmail réellement envoyés (SMTP configuré et testé).
- **DevOps** : un fichier Compose par nœud (`infra\nodes\node-*.yml`) : infra, MS1, MS2, MS3, MS4, MS5, frontend.

## Points de contrôle pendant la démo

- `docker ps` : tous les conteneurs `forsa-ms1…ms5` + `forsa-frontend` en `Up`.
- Dans le navigateur : Inspect → Application → Local Storage → **aucun token** (juste le profil d’affichage).
- `/api/admin/dashboard` avec un compte client → **403** (l’admin est protégé côté serveur).
- Avis : ouvrir deux articles du même commerçant → chaque article n’affiche que **ses** avis.
