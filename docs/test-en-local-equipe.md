# Tester FORSA en local (équipe) — branche `devops`

> But : vérifier que le code marche sur **ta propre machine**, avec tes
> propres données locales. Rien à installer depuis le PC d'un collègue :
> on clone le dépôt, on lance les tests, et (optionnel) la stack complète.

⚠️ **À ne jamais envoyer/commiter** : les fichiers `.env` réels, les clés
`services/ms1-accounts/keys/*.pem`, le token Telegram, les mots de passe
SMTP. Chacun génère les siens.

## Prérequis (Windows)

- Git, Docker Desktop (démarré), Python 3.12+ (`py -3.12 --version`), Node 20+

## 1. Récupérer le code

```powershell
git clone https://github.com/Lydia-Mokrani/FORSA.git
cd FORSA
git checkout devops
```

## 2. Vérifier le code = lancer les suites de tests

Chaque microservice Django se teste seul, en SQLite en mémoire
(sauf MS2, voir ci-dessous). PowerShell, service par service :

```powershell
cd services\ms1-accounts
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe manage.py test
```

Résultats attendus (branche `devops`) :

| Service | Dossier | Tests attendus |
| :--- | :--- | :--- |
| MS1 Accounts | `services/ms1-accounts` | **34/34** |
| MS3 Reservations | `services/ms3-reservations-django` | **18/18** |
| MS4 Trust | `services/ms4-trust-django` | **37/37** |
| MS5 Notifications | `services/ms5-notifications` | **16/16** |
| MS2 Catalogue | `services/ms2-catalogue-django` | **262/262** sur PostgreSQL uniquement |

MS2 utilise des enums natifs PostgreSQL : ses tests échouent sur SQLite,
ce n'est pas un bug. PostgreSQL éphémère pour MS2 :

```powershell
docker run -d --name forsa-test-pg -e POSTGRES_PASSWORD=test -e POSTGRES_DB=ms2_catalogue -p 55435:5432 postgres:16-alpine
$env:DATABASE_URL = "postgresql://postgres:test@127.0.0.1:55435/ms2_catalogue"
cd services\ms2-catalogue-django
py -3.12 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe manage.py test
Remove-Item Env:DATABASE_URL
docker rm -f forsa-test-pg
```

Frontend (build TypeScript + Vite) :

```powershell
cd frontend
npm install
npm run build
```

## 3. (Optionnel) Lancer la stack complète locale

Ordre de démarrage (chaque service dans son propre dossier/terminal) :

1. **Infrastructure** : `npm run dev:infra` à la racine
   (Traefik `:8080`, Consul `:8500`, RabbitMQ `:15672`, réseau `forsa-network`).
2. **Boîte mail locale** (aucun vrai email envoyé) :
   `docker run -d --name forsa-mailpit -p 1025:1025 -p 8025:8025 axllent/mailpit`
   → interface http://localhost:8025/
3. **MS1** : copier `infra/.env.example` vers `infra/.env`, remplacer les
   `CHANGE_ME_*`, générer la paire de clés RSA dans
   `services/ms1-accounts/keys/` (`private.pem`/`public.pem`), puis
   `docker compose --env-file infra/.env -f infra/nodes/node-ms1.yml up -d --build`
   (l'endpoint `seed_demo` crée les comptes de test au premier lancement :
   admin `admin@forsa.dz` / `Admin1234!`, client/marchand `Forsa2026!`).
4. **MS2 / MS3** : mêmes fichiers `infra/nodes/node-ms2.yml` / `node-ms3.yml`
   (Docker, bases PostgreSQL locales dédiées).
5. **MS4** : `cd services/ms4-trust-django` puis
   `docker compose up -d --build` (base `forsa_trust` intégrée, port 3004 ;
   définir `DJANGO_SECRET_KEY` dans son `.env`).
6. **MS5** : mode local DEBUG (SQLite du service, Mailpit) — créer
   `services/ms5-notifications/.env` avec `EMAIL_DRIVER=mailpit`,
   `JWT_PUBLIC_KEY_PATH=../ms1-accounts/keys/public.pem`,
   `RABBITMQ_URL` pointant sur ton RabbitMQ local, puis
   `python manage.py migrate` + `python manage.py runserver 127.0.0.1:3005`.
   ⚠️ **Un seul poller Telegram par bot** : ne mets un token Telegram que
   si tu crées ton propre bot chez @BotFather (sinon conflit 409 avec le
   poller des collègues) — laisse le token vide pour tester le reste.
7. **Frontend** : `cd frontend` puis `npm run dev` → http://localhost:5173/
   (le proxy Vite route `/api/...` vers MS1–MS5 sur `localhost:3001`–`3005`).

Vérification rapide (PowerShell) :

```powershell
3001,3002,3003,3004,3005 | ForEach-Object { try { "$_ -> $((Invoke-WebRequest \"http://localhost:$_/health\" -UseBasicParsing).StatusCode)" } catch { "$_ -> DOWN" } }
```

## Points d'attention

- Tous les services doivent partager **le même RabbitMQ** (`RABBITMQ_URL`
  alignée), sinon les événements inter-services ne circulent pas.
- Les JWT sont en RS256 : MS2–MS5 valident avec la clé **publique** de MS1
  (fichier `public.pem` ou endpoint `/api/auth/public-key` de MS1).
- Ne pas committer les `.env`, les clés ni `db.sqlite3` : ils sont gitignorés.
