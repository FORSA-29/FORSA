# FORSA — Déploiement sur 1 serveur (VPS), chaque service séparé

Architecture : **un seul serveur**, mais **chaque service seul dans son conteneur**
(MS1, MS2, MS3, MS4, MS5, frontend), reliés par le réseau Docker privé
`forsa-network`, avec **un seul domaine public en HTTPS** (Traefik + Let's Encrypt).
La base MS1 est déjà sur **Supabase** (voir `.env`). MS2/MS3/MS4 gardent leur
PostgreSQL en conteneur (démarré par leur `node-*.yml`).

```
Internet ──HTTPS──▶ Traefik (443, certif auto) ──▶ Frontend nginx (SPA)
                                                      │ /api/... relayé en interne
                                                      ▼
                                            Traefik (:80 interne, Consul)
                                     MS1 / MS2 / MS3 / MS4 / MS5 (conteneurs)
```

## 1. Prérequis

- Un VPS Ubuntu 22.04/24.04, **2 vCPU / 4 Go RAM minimum** (ex. Hetzner CX22,
  Contabo Cloud VPS S/M) — ~4 à 6 €/mois.
- Un nom de domaine (ex. `forsa.dz`) avec un enregistrement **A → IP du VPS**.
  Le certificat HTTPS automatique exige que le DNS pointe déjà sur le serveur.

## 2. Installer Docker sur le VPS

```bash
sudo apt update && sudo apt install -y git ufw
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER   # puis se reconnecter
sudo ufw allow 22,80,443/tcp && sudo ufw enable
```

## 3. Récupérer le code + les `.env`

```bash
git clone -b devops https://github.com/Lydia-Mokrani/FORSA.git /opt/forsa
cd /opt/forsa
```

Copie ensuite, **en privé** (jamais sur GitHub), les fichiers du dossier
`FORSA-FINAL` de ton PC vers le serveur, aux mêmes endroits :

- `infra\.env` + `infra\nodes\.env` (configuration complète, 63+ variables)
- `services\ms1-accounts\.env`, `services\ms4-trust-django\.env`,
  `services\ms5-notifications\.env`, `frontend\.env`

Dans `infra\.env`, remplace les valeurs d’exemple :

```ini
DOMAIN=ton-domaine.dz
ACME_EMAIL=ton@email.domain
```

(`MS1_DATABASE_URL` y pointe déjà sur Supabase.)

## 4. Lancer, dans l’ordre

```bash
cd infra/nodes
docker network create forsa-network        # une seule fois
docker compose -f node-infra-prod.yml    up -d --build   # Consul, RabbitMQ, Traefik HTTPS
docker compose -f node-ms1.yml           up -d --build   # Comptes (DB Supabase via .env)
docker compose -f node-ms2.yml           up -d --build   # Catalogue + sa DB
docker compose -f node-ms3.yml           up -d --build   # Réservations + sa DB
docker compose -f node-ms4.yml           up -d --build   # Trust + sa DB
docker compose -f node-ms5.yml           up -d --build   # Notifications + Bot Telegram
docker compose -f node-frontend-prod.yml up -d --build   # Site public (HTTPS)
docker ps   # tout doit être "Up", MS* "healthy"
```

Ouvre ensuite **https://ton-domaine.dz** et connecte-toi :

- Admin : `admin@forsa.dz` / `Admin1234!`
- Client : `client1@forsa.dz` / `Forsa2026!`

## 5. Vérifications rapides

```bash
curl -I http://ton-domaine.dz     # Traefik répond (HTTP)
curl -I https://ton-domaine.dz    # 200 + certificat valide (1re émission : ~30 s)
docker logs forsa-traefik --tail 20
docker logs forsa-ms1-accounts-1 --tail 20   # migrations + "Listening"
```

Tableaux de bord (uniquement via le serveur, en SSH tunnel) :

```bash
ssh -L 8080:127.0.0.1:8080 -L 8500:127.0.0.1:8500 -L 15672:127.0.0.1:15672 user@ton-vps
# puis http://localhost:8080 (Traefik) · :8500/ui (Consul) · :15672 (RabbitMQ)
```

## 6. Mettre à jour (après un nouveau commit sur GitHub `devops`)

```bash
cd /opt/forsa && git pull origin devops
cd infra/nodes
docker compose -f node-msX.yml up -d --build   # relancer le(s) service(s) modifié(s)
docker compose -f node-frontend-prod.yml up -d --build   # si frontend modifié
```

## Notes importantes

- **Ne lance jamais `node-frontend.yml` (port 8081) en production** : utilise
  `node-frontend-prod.yml` (HTTPS via Traefik).
- MS1 seul peut être lancé sans son PostgreSQL local (`up -d --no-deps ms1-accounts-1`) :
  sa base est sur Supabase. Laisser tourner `ms1-postgres` ne coûte rien, il sert de secours.
- MS5 (bot Telegram) est un **singleton** : ne lance qu’un seul exemplaire
  (sinon erreur Telegram 409). Les hébergeurs « gratuits qui dorment » sont à éviter.
- Les `.env` ne sont **jamais** sur GitHub (ignorés par Git) : sur le serveur,
  `chmod 600 infra/.env infra/nodes/.env` pour les protéger.
- Sauvegardes : les données vivent dans les volumes Docker (`*_data`) + Supabase (MS1).
  Pense à `docker volume ls` et à exporter les bases régulièrement.
