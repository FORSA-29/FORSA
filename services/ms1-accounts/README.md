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

## Commandes utiles

```bash
python manage.py migrate
python manage.py seed_demo
python manage.py start_consumer
python manage.py test
```
