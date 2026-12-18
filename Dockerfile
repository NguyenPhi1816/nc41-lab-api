# syntax=docker/dockerfile:1

FROM node:22-slim AS builder
WORKDIR /app

RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund

COPY prisma ./prisma
RUN npx prisma generate

COPY tsconfig.json tsconfig.build.json nest-cli.json eslint.config.mjs .prettierrc ./
COPY src ./src
COPY test ./test

RUN npm run lint && npm run test && npm run test:e2e && npm run build
RUN npm prune --omit=dev && npx prisma generate

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=10000

RUN apt-get update -y && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*

COPY --from=builder --chown=node:node /app/package.json ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/prisma ./prisma
COPY --from=builder --chown=node:node /app/dist ./dist
COPY --chown=node:node public ./public

RUN mkdir -p /app/public/community-previews && chown node:node /app && chown -R node:node /app/public

USER node
EXPOSE 10000

CMD ["sh", "-c", "./node_modules/.bin/prisma db push --skip-generate && node prisma/seed-community.mjs && exec node dist/main"]
