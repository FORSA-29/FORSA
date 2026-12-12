# Preuve de déploiement multi-serveurs — FORSA (WAMS 2026)

Ce dossier contient la **procédure de preuve** et les **preuves collectées** pour la
contrainte 2.7 du sujet : *un service = un serveur*.

> **Règle d'or :** une capture d'écran seule ne prouve rien. Il faut pour chaque nœud :
> le **nom d'hôte**, son **adresse IP**, la **liste des conteneurs Docker** qui y tournent,
> et une **preuve vue depuis un autre nœud** (curl, Consul, Traefik).

---

## 1. Topologie cible

| Nœud | Hôte | IP (exemple) | Conteneurs attendus | Ports exposés |
|---|---|---|---|---|
| **S0 — infra** | `forsa-s0` | `10.0.0.10` | `forsa-consul`, `forsa-rabbitmq`, `forsa-traefik` | 80, 8500, 5672 (15672/8080 en localhost) |
| **S1 — comptes** | `forsa-s1` | `10.0.0.11` | `forsa-ms1-postgres`, `forsa-ms1-accounts-1`, `forsa-ms1-accounts-2` | 3001, 3012, 5433 |
| **S2 — catalogue** | `forsa-s2` | `10.0.0.12` | `forsa-ms2-postgres`, `forsa-ms2-catalogue`, `forsa-ms2-consumers`, `forsa-ms2-expiration` | 3002, 5435 |
| **S3 — réservations** | `forsa-s3` | `10.0.0.13` | `forsa-ms3-postgres`, `forsa-ms3-api`, `forsa-ms3-consumers`, `forsa-ms3-expiration` | 3003, 5436 |
| **S4 — interface** | `forsa-s4` | `10.0.0.14` | `forsa-frontend` | 8081 |

Les IP ci-dessus sont celles de `infra/.env.example`. Adapte-les à ton réseau (LAN,
host-only VirtualBox/VMware/Hyper-V, ou VPC cloud) **partout** dans les `.env`.

> Les VM comptaient comme des serveurs distincts : chacune a **son propre démon Docker**,
> sa propre IP et son propre système. Pour être au-dessus de tout doute, utilise des
> machines physiques ou des VM sur des hyperviseurs différents.

---

## 2. Préparation des machines

Sur **chaque** VM :

```bash
# 1. Docker + Compose
docker --version && docker compose version

# 2. Récupérer le code (même commit partout)
git clone https://github.com/Lydia-Mokrani/FORSA.git
cd FORSA
git checkout devops
git log -1 --oneline

# 3. Réseau Docker local (exigé par les fichiers Compose : external: true)
docker network create forsa-network

# 4. Pare-feu : autoriser les ports du tableau ci-dessus entre les VM
#    (ufw exemple)
sudo ufw allow from 10.0.0.0/24 to any port 80,3001,3002,3003,3012,8500,5672 proto tcp
```

> **Important :** un réseau Docker `bridge` est **local à une machine**. Entre deux hôtes,
> on communique par **IP:port**, jamais par nom de conteneur. C'est pour cela que
> `SERVICE_ADDRESS`, `MS1_PUBLIC_KEY_URL`, `MS2_URL`, `MEDIA_BASE_URL` et
> `TRAEFIK_UPSTREAM` sont des adresses IP dans un déploiement multi-nœuds.

---

## 3. Fichier `infra/.env` par nœud

Copier `infra/.env.example` → `infra/.env` sur chaque machine, puis ajuster **au minimum** :

### S1 (MS1)

```dotenv
SERVICE_ADDRESS=10.0.0.11
CONSUL_HOST=10.0.0.10
RABBITMQ_URL=amqp://forsa_user:MOT_DE_PASSE@10.0.0.10:5672
MS1_DATABASE_URL=postgresql://forsa:MOT_DE_PASSE@ms1-postgres:5432/forsa_accounts
MS1_1_PORT=3001
MS1_2_PORT=3002
MS1_2_PUBLISHED_PORT=3012
```

### S2 (MS2)

```dotenv
SERVICE_ADDRESS=10.0.0.12
CONSUL_HOST=10.0.0.10
RABBITMQ_URL=amqp://forsa_user:MOT_DE_PASSE@10.0.0.10:5672
MS1_PUBLIC_KEY_URL=http://10.0.0.11:3001/api/auth/public-key
MS2_PORT=3002
MS2_POSTGRES_PASSWORD=MOT_DE_PASSE
MEDIA_BASE_URL=http://10.0.0.12:3002/media
CORS_ORIGIN=http://10.0.0.14:8081
```

### S3 (MS3)

```dotenv
SERVICE_ADDRESS=10.0.0.13
CONSUL_HOST=10.0.0.10
RABBITMQ_URL=amqp://forsa_user:MOT_DE_PASSE@10.0.0.10:5672
MS1_PUBLIC_KEY_URL=http://10.0.0.11:3001/api/auth/public-key
MS2_URL=http://10.0.0.12:3002
MS3_PORT=3003
MS3_POSTGRES_PASSWORD=MOT_DE_PASSE
CORS_ORIGINS=http://10.0.0.14:8081
```

### S0 (infra)

```dotenv
RABBITMQ_USER=forsa_user
RABBITMQ_PASSWORD=MOT_DE_PASSE
CONSUL_PORT=8500
TRAEFIK_HTTP_PORT=80
```

### S4 (frontend)

```dotenv
FRONTEND_PORT=8081
TRAEFIK_UPSTREAM=10.0.0.10:80
```

> Les secrets (`JWT_PRIVATE_KEY`, `SECRET_KEY`, mots de passe) doivent être **identiques
> là où c'est nécessaire** (même `JWT_PRIVATE_KEY` sur les 2 instances MS1) et **différents
> par service** pour les bases. `infra/.env` n'est jamais commité.

---

## 4. Démarrage (ordre imposé)

```bash
# 1) S0
docker compose -f infra/nodes/node-infra.yml up -d

# 2) S1, puis S2, puis S3 (chacun sur sa machine)
docker compose -f infra/nodes/node-ms1.yml up -d --build
docker compose -f infra/nodes/node-ms2.yml up -d --build
docker compose -f infra/nodes/node-ms3.yml up -d --build

# 3) S4
docker compose -f infra/nodes/node-frontend.yml up -d --build
```

Migrations / seeds (une fois par base, sur le nœud concerné) :

```bash
# S1
docker exec forsa-ms1-accounts-1 python manage.py migrate
docker exec forsa-ms1-accounts-1 python manage.py seed_demo
# S2
docker exec forsa-ms2-catalogue python manage.py migrate
docker exec forsa-ms2-catalogue python manage.py seed_categories
# S3
docker exec forsa-ms3-api python manage.py migrate
docker exec forsa-ms3-api python manage.py seed_demo
```

---

## 5. Collecte de preuves (automatique)

Deux scripts fournis dans `infra/scripts/` :

| Script | Où l'exécuter | Ce qu'il produit |
|---|---|---|
| `collect-node-proof.sh` | sur **chaque** nœud S0→S4 | `proof-<hostname>-<date>.txt` : hostname, IP, OS, Docker, conteneurs, ports, health local |
| `verify-multi-node.sh` | depuis S0 (ou ton PC) | `verify-<date>.txt` : connectivité TCP, health via IP, services Consul avec leurs adresses, routage Traefik, frontend |

```bash
# Sur chaque VM (S0 à S4)
chmod +x infra/scripts/*.sh
./infra/scripts/collect-node-proof.sh docs/preuves

# Depuis S0
S1_IP=10.0.0.11 S2_IP=10.0.0.12 S3_IP=10.0.0.13 S4_IP=10.0.0.14 \
CONSUL_URL=http://10.0.0.10:8500 TRAEFIK_URL=http://10.0.0.10 \
./infra/scripts/verify-multi-node.sh docs/preuves
```

### Captures d'écran à ajouter (en plus des fichiers texte)

1. **S0** : `docker ps` + `http://10.0.0.10:8500/ui` montrant `ms1-accounts`,
   `ms2-catalogue`, `ms3-reservations` en vert, avec les adresses `10.0.0.11/12/13`.
2. **S1** : `hostname`, `ip -4 addr`, `docker ps` (uniquement MS1 + sa base).
3. **S2** : idem (uniquement MS2 + ses workers + sa base).
4. **S3** : idem (uniquement MS3 + ses workers + sa base).
5. **S4** : navigateur sur `http://10.0.0.14:8081`, connexion réelle, offre, réservation.
6. **S0** : dashboard Traefik `http://127.0.0.1:8080` (ou tunnel SSH) avec les routeurs
   MS1/MS2/MS3 et leurs adresses backend distantes.
7. **RabbitMQ** : `http://127.0.0.1:15672` → *Connections* montre les IP des nœuds
   `10.0.0.11/12/13` (preuve que les workers sont bien sur des machines distinctes).

---

## 6. Le test qui ne peut pas être truqué

Depuis S4 ou S0, arrête MS2 **sur S2** :

```bash
# sur S2
docker stop forsa-ms2-catalogue

# depuis S4
curl -i http://10.0.0.14:8081/api/categories   # doit renvoyer 502/503
```

Puis redémarre :

```bash
docker start forsa-ms2-catalogue
curl -i http://10.0.0.14:8081/api/categories   # 200 à nouveau
```

Cela prouve que l'API consommée par l'UI tourne bien **sur S2**, pas en local sur S0/S4.
Fais la même chose avec MS1 (login indisponible) et MS3 (réservations indisponibles),
en capturant les codes HTTP.

---

## 7. Checklist à remplir (à joindre au rapport)

| # | Preuve | Fichier / capture | OK |
|---|---|---|---|
| 1 | 5 hôtes distincts, 5 IP distinctes | `collect-node-proof.sh` ×5 | ☐ |
| 2 | Chaque `docker ps` ne contient que les conteneurs de son service | captures S1–S4 | ☐ |
| 3 | Consul voit 3 services avec les bonnes `Address` | `verify-multi-node.sh` + UI | ☐ |
| 4 | Traefik route vers les IP distantes | dashboard + `/api/categories` 200 | ☐ |
| 5 | RabbitMQ voit les connexions des 3 nœuds | capture *Connections* | ☐ |
| 6 | Arrêt de MS2 → 502/503 depuis S4, redémarrage → 200 | captures avant/après | ☐ |
| 7 | Parcours client complet depuis S4 | capture navigateur | ☐ |
| 8 | Aucun `localhost`/nom de conteneur dans les `.env` inter-nœuds | `grep` des `.env` | ☐ |

Une fois les fichiers et captures réunis ici, la contrainte 2.7 passe de
« prêt mais non prouvé » à **« déployé et prouvé »**.

---

## 8. Si tu n'as qu'un seul PC

C'est le cas de la démo actuelle. Trois options, de la plus forte à la plus faible :

1. **Machines physiques / cloud** (recommandé) : 4–5 petites VM (Azure for Students,
   Oracle Free Tier, ton lycée/UMBB). Chaque VM a sa propre IP publique/privée.
2. **VM locales** (VirtualBox/VMware/Hyper-V) avec réseau **ponté** ou **host-only** :
   5 VM de 1–2 Go de RAM. Ce sont de vrais hôtes séparés du point de vue Docker/réseau.
   Prévoir 10–12 Go de RAM sur le PC hôte ; sinon 3 VM (S0+S1, S2, S3) et l'UI sur S0
   en assumant une exception documentée.
3. **Un seul PC, un seul Docker** : ne peut **pas** prouver la contrainte 2.7. C'est
   exactement l'état actuel de la démo locale — à dire honnêtement au jury, avec la
   procédure ci-dessus comme plan de déploiement prêt.

---

## 9. Pièges déjà corrigés / à éviter

| Piège | Conséquence | Correction |
|---|---|---|
| Consul : port 8500 publié 2 fois + `CONSUL_BIND_INTERFACE=eth0` | conteneur Consul ne démarre pas | **corrigé** dans `node-infra.yml` |
| MS1 instance 2 publiée sur 3002 | conflit avec MS2 | **corrigé** : `MS1_2_PUBLISHED_PORT=3012` |
| MS5 Node absent de `devops` | `docker compose up` échoue | **corrigé** : profil `ms5` |
| `MS2_URL=http://ms2-catalogue:3002` entre hôtes | MS3 ne joint jamais MS2 | utiliser `http://10.0.0.12:3002` |
| `MS1_PUBLIC_KEY_URL` vers `10.0.0.10:3001` | MS2/MS3 ne vérifient aucun JWT (401) | utiliser `http://10.0.0.11:3001/...` |
| UI sur S4 avec `proxy_pass http://forsa-traefik` | nginx ne résout pas Traefik | `TRAEFIK_UPSTREAM=10.0.0.10:80` |
| CORS limité à `localhost:5173` | l'UI distante est bloquée | ajouter `http://10.0.0.14:8081` |
| Noms de conteneurs dans les URLs | échec inter-hôtes | toujours IP:port |
