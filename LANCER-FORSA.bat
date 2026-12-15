@echo off
title FORSA - Lancement complet (ms1 a ms5 + frontend)
cd /d %~dp0infra\nodes

echo [1/8] Reseau Docker forsa-network...
docker network inspect forsa-network >nul 2>&1 || docker network create forsa-network

echo [2/8] Infra : Consul, RabbitMQ, Traefik...
docker compose -f node-infra.yml up -d --build

echo [3/8] MS1 : Comptes...
docker compose -f node-ms1.yml up -d --build

echo [4/8] MS2 : Catalogue...
docker compose -f node-ms2.yml up -d --build

echo [5/8] MS3 : Reservations...
docker compose -f node-ms3.yml up -d --build

echo [6/8] MS4 : Trust (remplacement propre des anciens conteneurs manuels, donnees conservees dans Postgres)...
docker rm -f forsa-ms4-trust forsa-ms4-consumers >nul 2>&1
docker compose -f node-ms4.yml up -d --build

echo [7/8] MS5 : Notifications + Bot Telegram...
docker rm -f forsa-ms5-notifications >nul 2>&1
docker compose -f node-ms5.yml up -d --build

echo [8/8] Frontend...
docker compose -f node-frontend.yml up -d --build

echo.
echo ===== FORSA EST LANCE =====
echo Site officiel (Docker) : http://localhost:8081
echo Alternative dev VS Code : ouvrir le dossier frontend, lancer "npm run dev" puis http://localhost:5173
echo Bot Telegram : @forsa_auth_bot (envoyer /start)
echo.
echo Comptes de demo :
echo   Admin  : admin@forsa.dz / Admin1234!
echo   Client : client1@forsa.dz / Forsa2026!
echo.
docker ps
pause
