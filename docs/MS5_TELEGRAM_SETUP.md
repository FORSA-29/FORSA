# FORSA — Mise en route complète MS1 + MS5 (Telegram)

> Guide à envoyer à la personne qui travaille sur **MS5**.
> Il permet de lancer **MS1 (accounts, port 3001)** et **MS5 (notifications + bot Telegram, port 3005)** sur une seule machine, avec PostgreSQL + RabbitMQ.

---

## 0. Ce qu'il faut fournir / préparer

| Élément | Obligatoire | Où le mettre |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Oui | `services/ms5-notifications/.env` |
| `TELEGRAM_BOT_USERNAME` | Oui | MS1 **et** MS5 `.env` (sans `@`) |
| `RABBITMQ_URL` | Oui | MS1 **et** MS5 `.env` (la même URL) |
| `DATABASE_URL` PostgreSQL | Oui pour **MS1 uniquement** | `services/ms1-accounts/.env` |
| `SECRET_KEY` + `INTERNAL_API_KEY` | Oui (dev : valeurs générées) | MS1 `.env` |
| Clés RSA JWT | Générées automatiquement en dev | `services/ms1-accounts/keys/` |

### ⚠️ Point important sur PostgreSQL

**MS5 n'a pas de base de données métier.**
Dans `services/ms5-notifications/config/settings.py`, la base est :

```python
DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}}
```

Donc :
- **ne pas** chercher ni inventer un `DATABASE_URL` pour MS5 ;
- **ne pas** lancer `migrate` pour MS5 (il n'y a rien à migrer) ;
- le seul `DATABASE_URL` nécessaire au flux Telegram est celui de **MS1**.

---

## 1. Créer le bot Telegram (5 min)

1. Ouvrir Telegram → **@BotFather**.
2. `/newbot` → donner un nom, puis un username terminé par `bot`
   (ex. `forsa_auth_bot`).
3. Copier le **token** affiché :
   `123456789:AAH...` → ce sera `TELEGRAM_BOT_TOKEN`.
4. Retenir le **username sans `@`** → ce sera `TELEGRAM_BOT_USERNAME`
   (le même dans MS1 et MS5).

> Un seul processus doit faire du `getUpdates` avec ce token.
> Si l'ancien service MS5 (Node) tourne encore quelque part avec le même bot,
> Telegram renverra **HTTP 409 Conflict**. Il faut l'arrêter.

---

## 2. RabbitMQ

### Option A — local avec Docker (recommandé pour tester)

```bash
docker run -d --name forsa-rabbitmq \
  -p 5672:5672 -p 15672:15672 \
  -e RABBITMQ_DEFAULT_USER=forsa_user \
  -e RABBITMQ_DEFAULT_PASS=forsa_password \
  rabbitmq:3.13-management-alpine
```

URL à mettre dans les deux `.env` :

```env
RABBITMQ_URL=amqp://forsa_user:forsa_password@localhost:5672
```

Interface : <http://localhost:15672> (`forsa_user` / `forsa_password`).

### Option B — hébergé (CloudAMQP, etc.)

Créer une instance, copier l'URL **AMQP** fournie. Elle ressemble à :

```env
RABBITMQ_URL=amqps://utilisateur:motdepasse@nom-instance.cloudamqp.com/vhost
```

- garder `amqps://` (TLS) ;
- si le mot de passe contient des caractères spéciaux, les encoder en URL
  (`@` → `%40`, `:` → `%3A`, etc.) ;
- MS1 et MS5 doivent pointer **exactement vers le même broker et le même vhost**,
  sinon les événements ne se croisent jamais.

Exchange utilisée par les deux services : `forsa.events` (topic, durable).

---

## 3. PostgreSQL pour MS1

### Option A — local avec Docker

```bash
docker run -d --name forsa-ms1-postgres \
  -p 5433:5432 \
  -e POSTGRES_DB=forsa_accounts \
  -e POSTGRES_USER=forsa \
  -e POSTGRES_PASSWORD=forsa_db_password \
  postgres:16-alpine
```

```env
DATABASE_URL=postgresql://forsa:forsa_db_password@127.0.0.1:5433/forsa_accounts
```

### Option B — hébergé (Neon / Supabase / autre)

```env
DATABASE_URL=postgresql://user:password@host:5432/base?sslmode=require
```

- MS1 accepte uniquement les schémas `postgres://` ou `postgresql://` ;
- pour un serveur managé, ajouter `?sslmode=require` ;
- ne pas mettre `?schema=public` (inutile pour Django, ignoré).

---

## 4. Fichiers `.env`

### 4.1 `services/ms1-accounts/.env`

```env
PORT=3001
DJANGO_ENV=development

SECRET_KEY=REMPLACER_PAR_UNE_VALEUR_ALEATOIRE
ALLOWED_HOSTS=localhost,127.0.0.1
CORS_ALLOW_ALL_ORIGINS=true

DATABASE_URL=postgresql://forsa:forsa_db_password@127.0.0.1:5433/forsa_accounts

EVENT_BUS_DRIVER=rabbitmq
RABBITMQ_URL=amqp://forsa_user:forsa_password@localhost:5672
RABBITMQ_EXCHANGE=forsa.events

TELEGRAM_BOT_USERNAME=forsa_auth_bot

CONSUL_ENABLED=false
INTERNAL_API_KEY=REMPLACER_PAR_UNE_AUTRE_VALEUR_ALEATOIRE

JWT_KEY_ID=forsa-ms1-auth-v1
JWT_PRIVATE_KEY_PATH=keys/private.pem
JWT_PUBLIC_KEY_PATH=keys/public.pem
```

Générer les deux secrets :

```bash
python -c "import secrets; print(secrets.token_urlsafe(50))"
```

### 4.2 `services/ms5-notifications/.env`

```env
DJANGO_ENV=development
PORT=3005
INSTANCE_ID=ms5-notifications-1

SECRET_KEY=REMPLACER_PAR_UNE_VALEUR_ALEATOIRE

TELEGRAM_BOT_TOKEN=123456789:AAH...
TELEGRAM_BOT_USERNAME=forsa_auth_bot

EVENT_BUS_DRIVER=rabbitmq
RABBITMQ_URL=amqp://forsa_user:forsa_password@localhost:5672
RABBITMQ_EXCHANGE=forsa.events
OTP_TTL_SECONDS=300

CONSUL_ENABLED=false

# Pas de SMTP nécessaire pour tester Telegram
EMAIL_DRIVER=log-masked
```

> MS5 charge aussi un `.env` à la racine du dépôt s'il existe.
> Éviter de mettre des valeurs contradictoires aux deux endroits.

---

## 5. MS1 — installation, clés RSA, migrations

```bash
cd services/ms1-accounts

python -m venv .venv
# Windows PowerShell :
.\.venv\Scripts\Activate.ps1
# macOS / Linux :
# source .venv/bin/activate

python -m pip install --upgrade pip
python -m pip install -r requirements.txt

python manage.py migrate
python manage.py seed_demo
```

Générer explicitement les clés RSA (sinon elles sont créées au premier démarrage en dev) :

```bash
python manage.py shell -c "from ops.jwt_keys import get_keys; get_keys(); print('RSA keys ready')"
```

Fichiers attendus :

```text
services/ms1-accounts/keys/private.pem
services/ms1-accounts/keys/public.pem
```

> Ces clés ne doivent **jamais** être commitées.
> En production (`DJANGO_ENV=production`), MS1 refuse de démarrer si elles manquent.

Démarrer MS1 :

```bash
python manage.py runserver 127.0.0.1:3001
```

Vérifier :

```bash
curl http://localhost:3001/health
```

---

## 6. MS5 — installation et démarrage

```bash
cd services/ms5-notifications

python -m venv .venv
.\.venv\Scripts\Activate.ps1

python -m pip install --upgrade pip
python -m pip install -r requirements.txt

python manage.py check
python manage.py runserver 127.0.0.1:3005
```

Ce seul processus suffit : `ops/apps.py` démarre automatiquement
- les consommateurs RabbitMQ (`challenge`, `otp`, `message`, `email`) ;
- le poller Telegram (long polling) ;
- Consul si activé.

Vérifier :

```bash
curl http://localhost:3005/health
```

Réponse attendue :

```json
{"status":"UP","service":"ms5-notifications","broker":"up", ...}
```

Si `broker` vaut autre chose que `up`, RabbitMQ n'est pas joignable depuis MS5.

> Alternative worker : `python manage.py start_consumer`
> (mais `runserver` démarre déjà tout en local).

---

## 7. Ordre de démarrage

1. PostgreSQL
2. RabbitMQ
3. MS1 (`3001`)
4. MS5 (`3005`)
5. Frontend React (`5173`)

Vérifications rapides :

```bash
curl http://localhost:3001/health
curl http://localhost:3005/health
```

Dans RabbitMQ (<http://localhost:15672> → Queues), on doit voir apparaître :

```text
q.ms1-accounts.telegram.contact.received
q.ms1-accounts.telegram.contact.rejected
q.ms5-notifications.telegram.challenge.created
q.ms5-notifications.telegram.send.otp
q.ms5-notifications.telegram.send.message
q.ms5-notifications.email.send
```

---

## 8. Flux Telegram complet (pour comprendre les tests)

```text
Utilisateur FORSA
   │  POST /api/auth/telegram/start  { "phone": "+213..." }
   ▼
MS1
   │  publie  telegram.challenge.created
   ▼
RabbitMQ (forsa.events)
   ▼
MS5
   │  garde le défi en mémoire (TTL 10 min)
   │  l'utilisateur ouvre https://t.me/<bot>?start=<nonce>
   │  le bot demande « Partager mon contact »
   │  l'utilisateur appuie sur le bouton
   │  publie  telegram.contact.received
   ▼
MS1
   │  vérifie que le numéro partagé == numéro demandé
   │  enregistre telegram_user_id / telegram_chat_id
   │  publie  telegram.send.otp
   ▼
MS5
   │  envoie le code OTP dans Telegram
   ▼
Utilisateur
   │  POST /api/auth/telegram/verify  { challengeId, code }
   ▼
MS1
   │  vérifie le hash du code → connexion
```

Règles importantes :
- le compte Telegram doit correspondre au numéro saisi ;
- il faut appuyer sur **« Partager mon contact »**, pas taper le numéro à la main ;
- l'utilisateur ne doit pas avoir bloqué le bot ;
- un défi expire en **10 minutes**, le code OTP en **5 minutes** ;
- redémarrer MS5 vide les défis en attente (ils sont en mémoire) : relancer la demande ;
- MS1 limite à **3 demandes / 10 min par numéro** et **10 / 10 min par IP**.

---

## 9. Test manuel rapide

Créer un défi :

```bash
curl -X POST http://localhost:3001/api/auth/telegram/start \
  -H "Content-Type: application/json" \
  -d "{\"phone\":\"+213550000011\"}"
```

La réponse contient un `deepLink` du type :

```text
https://t.me/forsa_auth_bot?start=...
```

1. Ouvrir ce lien sur le téléphone.
2. Appuyer sur **Démarrer**, puis **Partager mon contact**.
3. Recevoir le code OTP dans Telegram.
4. Vérifier :

```bash
curl -X POST http://localhost:3001/api/auth/telegram/verify \
  -H "Content-Type: application/json" \
  -d "{\"challengeId\":\"<id>\",\"code\":\"<code>\"}"
```

Comptes de démonstration après `seed_demo` :
- client : `client1@forsa.dz` / `Forsa2026!`
- commerçant : `larose@forsa.dz` / `Forsa2026!`
- admin : `admin@forsa.dz` / `Admin1234!`

---

## 10. Dépannage

| Symptôme | Cause probable | Correction |
|---|---|---|
| MS5 ne reçoit rien | RabbitMQ différent, mauvais vhost, exchange différente | même `RABBITMQ_URL` + `RABBITMQ_EXCHANGE=forsa.events` des deux côtés |
| `409 Conflict` Telegram | deux pollers utilisent le même token | arrêter l'ancien MS5 / ne garder qu'un seul processus |
| Bot muet, logs `401`/`404` | token invalide ou bot supprimé | refaire le token avec BotFather |
| Lien « expiré ou invalide » | MS5 redémarré ou défi > 10 min | relancer la demande depuis FORSA |
| « Numéro non concordant » | contact Telegram ≠ numéro saisi | utiliser le compte Telegram du bon numéro |
| `BrokerUnavailable` sur MS1 | RabbitMQ arrêté | démarrer RabbitMQ, vérifier `/health` |
| `DATABASE_URL doit pointer vers PostgreSQL` | schéma `mysql://` ou autre | utiliser `postgresql://...` |
| Migrations MS1 en échec | base inaccessible / mauvais port | local Docker = `5433`, Postgres natif = `5432` |
| `broker: down` dans MS5 `/health` | URL AMQP invalide ou TLS CloudAMQP | garder `amqps://`, encoder le mot de passe |
| Le bot répond mais MS1 ne valide pas | consommateur MS1 arrêté | redémarrer MS1, vérifier la queue `q.ms1-accounts.telegram.contact.received` |

---

## 11. Sécurité

- Ne jamais commiter `.env`, `TELEGRAM_BOT_TOKEN`, `SECRET_KEY`, `INTERNAL_API_KEY`
  ni `keys/private.pem`.
- Si un token a fuité : BotFather → `/revoke` → nouveau token → redéployer MS5.
- En production : `DJANGO_ENV=production`, `DEBUG=false`, `ALLOWED_HOSTS` explicite,
  `CORS_ALLOWED_ORIGINS` explicite, TLS obligatoire, un seul worker MS5.
- MS5 doit rester en **1 seule instance** (état Telegram en mémoire + poller singleton).

---

## 12. Résumé des ports

| Service | Port |
|---|---|
| Frontend React | `5173` |
| MS1 Accounts | `3001` |
| MS2 Catalogue | `3002` |
| MS3 Reservations | `3003` |
| MS4 Trust | `3004` |
| MS5 Notifications | `3005` |
| PostgreSQL local | `5433` |
| RabbitMQ AMQP | `5672` |
| RabbitMQ Management | `15672` |
