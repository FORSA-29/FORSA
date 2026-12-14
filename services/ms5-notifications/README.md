# MS5 — Notifications, Centre In-App & Bot Telegram (Django) 👤

**Responsable :** Asma (Personne 5)  
**Serveur de déploiement :** S5 (`10.0.0.15`)  
**Port HTTP :** `3005`  
**Base de données :** `forsa_ms5_notifications` (PostgreSQL)  
**Routage Traefik :** `/api/notifications`

---

## 📌 Rôles et Responsabilités
- **Centre de notifications in-app (`/api/notifications`) :** Historique paginé, filtre non-lus, marquage unitaire (`PATCH /api/notifications/:id/read`) et global (`POST /api/notifications/read-all`) protégés par JWT RS256.
- **Passerelle Bot Telegram Singleton :** Long polling officiel, gestion des défis OTP (`telegram.challenge.created`, `telegram.send.otp`, `telegram.contact.received`).
- **Worker d'envoi d'e-mails :** Consommation RabbitMQ (`email.send` + événements métier), persistance PostgreSQL, réessai exponentiel, modes `mailpit`, `smtp` et `log-masked`.
- **Sonde WAMS :** `GET /health` + enregistrement Consul.

---

## 🚀 Démarrage local (Python / Django)
```powershell
cd services/ms5-notifications
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe manage.py migrate
.\.venv\Scripts\python.exe manage.py test
.\.venv\Scripts\python.exe manage.py runserver 127.0.0.1:3005 --noreload
```
