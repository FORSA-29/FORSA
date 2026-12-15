# ─────────────────────────────────────────────────────────────────────────────
# MS3 — Reservations service (multi-stage build)
#
# Build from the repository root because the service depends on the
# @forsa/common workspace package:
#
#   docker build -f services/ms3-reservations/Dockerfile -t forsa/ms3 .
#
# The compose file services/ms3-reservations/docker-compose.yml already sets
# the correct context, so `docker compose up` works from that folder.
# ─────────────────────────────────────────────────────────────────────────────

##############################################
# Stage 1 — Build
##############################################
FROM node:22-alpine AS builder

WORKDIR /app

# Shared package: installed and compiled first.
COPY packages/common ./packages/common
RUN cd packages/common && npm install && npm run build

# Service dependencies. @forsa/common is a workspace placeholder in the
# monorepo, so it is re-pointed to the local package inside the image.
COPY services/ms3-reservations/package.json ./services/ms3-reservations/package.json
RUN cd services/ms3-reservations \
    && npm pkg set dependencies.@forsa/common="file:../../packages/common" \
    && npm install

# Service source + compile.
COPY services/ms3-reservations ./services/ms3-reservations
RUN cd services/ms3-reservations \
    && npm run build \
    && npx prisma generate

##############################################
# Stage 2 — Production image
##############################################
FROM node:22-alpine AS production

WORKDIR /app/services/ms3-reservations

ENV NODE_ENV=production

COPY --from=builder /app/packages/common /app/packages/common
COPY --from=builder /app/services/ms3-reservations/package.json ./package.json
COPY --from=builder /app/services/ms3-reservations/node_modules ./node_modules
COPY --from=builder /app/services/ms3-reservations/dist ./dist
COPY --from=builder /app/services/ms3-reservations/prisma ./prisma

EXPOSE 3003

# Apply pending migrations then start the compiled server.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
