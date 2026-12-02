# syntax=docker/dockerfile:1.7
#
# Qorva production image: the Next.js web app plus the tsx workers (alerts, bounty hunter).
# One image, three possible commands; see deploy/docker-compose.yml.
#
# Build context is the repository root:
#   docker compose --env-file .env.production -f deploy/docker-compose.yml build
# deploy/Dockerfile.dockerignore keeps .env*, .qorva/ (operator keys, testnet state) and
# local build output out of the context.

ARG NODE_IMAGE=node:22-bookworm-slim

# ---------------------------------------------------------------- deps
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# Dev dependencies are kept on purpose: the workers run under tsx.
RUN npm ci --no-audit --no-fund

# ---------------------------------------------------------------- build
FROM ${NODE_IMAGE} AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# NEXT_PUBLIC_* values used by client components are inlined at build time.
# (The /alerts page and the alert worker also read them at runtime.)
ARG NEXT_PUBLIC_QORVA_URL=""
ARG NEXT_PUBLIC_TELEGRAM_BOT=""
ENV NEXT_PUBLIC_QORVA_URL=${NEXT_PUBLIC_QORVA_URL} \
    NEXT_PUBLIC_TELEGRAM_BOT=${NEXT_PUBLIC_TELEGRAM_BOT}
RUN npm run build

# ---------------------------------------------------------------- runtime
FROM ${NODE_IMAGE} AS runtime
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3098
COPY --from=build --chown=node:node /app/package.json /app/package-lock.json /app/next.config.mjs /app/tsconfig.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next ./.next
COPY --from=build --chown=node:node /app/public ./public
COPY --from=build --chown=node:node /app/src ./src
COPY --from=build --chown=node:node /app/scripts ./scripts
COPY --from=build --chown=node:node /app/workers ./workers
# Data dir (health board, alert store, hunter state). Mount a volume here.
RUN mkdir -p /app/.qorva && chown node:node /app/.qorva
USER node
EXPOSE 3098

# Inside the container Next must listen on all interfaces; docker-compose publishes the port on
# 127.0.0.1 only, so it is still reachable from the host's reverse proxy and nowhere else.
CMD ["node_modules/.bin/next", "start", "-p", "3098", "-H", "0.0.0.0", "--keepAliveTimeout", "125000"]
