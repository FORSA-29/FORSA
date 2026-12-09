FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
COPY packages/common/package.json ./packages/common/
COPY services/ms1-accounts/package.json ./services/ms1-accounts/
COPY services/ms2-catalogue/package.json ./services/ms2-catalogue/
COPY services/ms4-trust/package.json ./services/ms4-trust/
COPY frontend/package.json ./frontend/

RUN npm ci --workspace=services/ms4-trust --workspace=packages/common --include-workspace-root

COPY packages/common/ ./packages/common/
RUN npm run build --workspace=packages/common

COPY services/ms4-trust/ ./services/ms4-trust/
WORKDIR /app/services/ms4-trust
RUN npx prisma generate
RUN npm run build

FROM node:22-alpine AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/common/package.json ./packages/common/
COPY services/ms1-accounts/package.json ./services/ms1-accounts/
COPY services/ms2-catalogue/package.json ./services/ms2-catalogue/
COPY services/ms4-trust/package.json ./services/ms4-trust/
COPY frontend/package.json ./frontend/

RUN npm ci --omit=dev --workspace=services/ms4-trust --workspace=packages/common --include-workspace-root

COPY --from=builder /app/packages/common/dist ./packages/common/dist
COPY --from=builder /app/services/ms4-trust/dist ./services/ms4-trust/dist
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/services/ms4-trust/prisma ./services/ms4-trust/prisma
COPY --from=builder /app/services/ms4-trust/openapi.yaml ./services/ms4-trust/openapi.yaml

WORKDIR /app/services/ms4-trust

RUN mkdir -p uploads/reports

EXPOSE 3004

CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
