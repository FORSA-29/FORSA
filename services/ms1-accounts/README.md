# MS1 — Accounts & Shops (Django + DRF)

Microservice d'authentification, de gestion des comptes utilisateurs, des boutiques et des pièces justificatives pour la plateforme **FORSA** (module WAMS, Université de Boumerdès).

## Stack technique
- **Framework** : Python 3.12 + Django 5.2 + Django REST Framework (DRF)
- **Modèle utilisateur** : `AbstractBaseUser` + `PermissionsMixin` + `CompteManager` + synchronisation automatique des `Group` Django (`CUSTOMER`, `MERCHANT`, `ADMIN`)
- **Base de données** : PostgreSQL (ORM Django + migrations), SQLite pour les tests unitaires
- **Authentification** : JWT asymétrique **RS256** (`PyJWT`), JWKS (`/api/auth/jwks`), refresh tokens rotatifs avec détection de rejeu
- **Bus d'événements** : RabbitMQ (`pika`) — exchange `forsa.events`, DLQ `forsa.dlq.queue`
- **Service Discovery & Gateway** : Consul + Traefik v3
- **Serveur WSGI** : Gunicorn

## Démarrage local

MS1 est une API Django : **Django ne sert pas le frontend React**. Pour voir le
site, lancer MS1 et le frontend dans deux terminaux séparés.

### 1. Base PostgreSQL locale

Docker Desktop doit être démarré :

```powershell
# depuis la racine du dépôt
docker compose --env-file infra/.env -f infra/nodes/node-ms1.yml up -d ms1-postgres
```

La base est exposée sur `127.0.0.1:5433` (voir `services/ms1-accounts/.env`).

### 2. Environnement Python

Créer un venv **dans le projet** (ou dans un dossier neutre, par exemple
`C:\Users\<user>\venvs\forsa-ms1`) évite de dépendre d'un chemin temporaire
d'outil externe :

```powershell
cd services/ms1-accounts
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

> Django 5.2 fonctionne avec Python 3.13. Si `python` n'est pas reconnu, utiliser
> `py -3.13` ou `.\.venv\Scripts\python.exe`. `.venv/` est déjà ignoré par Git.

### 3. API Django

```powershell
cd services/ms1-accounts
python manage.py migrate
python manage.py seed_demo
python manage.py runserver 127.0.0.1:3001
```

L'API répond sur [http://localhost:3001](http://localhost:3001) :
`/health`, `/api/auth/login`, `/api/users/me`, `/api/shops/...`.

> En local, `.env` contient `RABBITMQ_ENABLED=false` : le bus d'événements est
> en mémoire. Pour consommer réellement RabbitMQ, démarrer l'infrastructure et
> passer `RABBITMQ_ENABLED=true`. Le consommateur tourne alors dans le processus
> Django ; `python manage.py start_consumer` reste disponible pour un worker
> dédié.

### 4. Frontend React

```powershell
cd frontend
npm install
npm run dev
```

Ouvrir [http://localhost:5173](http://localhost:5173). Le proxy Vite envoie
`/api` vers MS1 (`http://localhost:3001`).

## Commandes utiles

```bash
python manage.py migrate
python manage.py seed_demo
python manage.py start_consumer
python manage.py test
```
