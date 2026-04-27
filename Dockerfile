# syntax=docker/dockerfile:1.7

# Playwright base image ships Node 20 + Chromium + all OS deps Stagehand needs.
# Pin to match the playwright dep in package.json.
ARG PLAYWRIGHT_VERSION=v1.50.0-jammy
FROM mcr.microsoft.com/playwright:${PLAYWRIGHT_VERSION} AS base
WORKDIR /app
ENV NODE_ENV=production \
    NPM_CONFIG_FUND=false \
    NPM_CONFIG_AUDIT=false

FROM base AS deps
COPY package.json ./
RUN npm install --include=dev

FROM deps AS build
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
RUN npm run build

FROM base AS runtime
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY migrations ./migrations
COPY src ./src
COPY scripts ./scripts
COPY tsconfig.json ./

USER pwuser

# tsc emits to dist/src/index.js (rootDir is the repo root).
CMD ["node", "dist/src/index.js"]
