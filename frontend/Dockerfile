# Frontend FORSA (React + Vite) — image de production
# Contexte de build : la RACINE du monorepo (dépendances gérées par le workspace
# npm racine). Le lockfile racine est volontairement ignoré ici : il a été
# généré sous Windows et ne contient que les binaires natifs win32 (TypeScript 7,
# Rolldown/Vite 8), ce qui casse l'installation dans une image Linux.
# L'image résout donc les dépendances depuis package.json (versions majeures
# verrouillées par les contraintes `~` / `^`).
#
#   docker build -f frontend/Dockerfile -t forsa-frontend .
#
# Étape 1 : compilation statique (Vite 8 => Node >= 20.19 / >= 22.12)
FROM node:22-alpine AS build
WORKDIR /app

COPY package.json ./
COPY packages/common/package.json ./packages/common/package.json
COPY frontend/package.json ./frontend/package.json

RUN npm install --workspace=frontend --package-lock=false --no-audit --no-fund

COPY frontend ./frontend
RUN npm run build --workspace=frontend

# Étape 2 : serveur statique nginx (SPA + proxy /api et /media vers Traefik)
FROM nginx:1.27-alpine
# Modèle envsubst : l'image officielle remplace ${TRAEFIK_UPSTREAM} au démarrage
# (utile quand l'UI est sur un nœud distinct de Traefik).
COPY frontend/nginx.conf /etc/nginx/templates/default.conf.template
ENV TRAEFIK_UPSTREAM=forsa-traefik:80
COPY --from=build /app/frontend/dist /usr/share/nginx/html

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
