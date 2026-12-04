# Base image pinned by digest (node:22.14.0-bookworm-slim) so builds are repeatable.
ARG NODE_IMAGE=node:22.14.0-bookworm-slim@sha256:1c18d9ab3af4585870b92e4dbc5cac5a0dc77dd13df1a5905cea89fc720eb05b

# ---- build: install all deps from the lockfile, compile TypeScript ----
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# ---- runtime: production deps only, non-root user ----
FROM ${NODE_IMAGE}
ENV NODE_ENV=production LLM_PROVIDER=mock PORT=3000 DB_PATH=/app/data/app.db SEED_SAMPLE=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY data/sample ./data/sample
COPY public ./public
RUN chown node:node /app/data
USER node
EXPOSE 3000
# Starts the API, audits the sample transcripts through the queue, prints the results, keeps serving.
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/src/server.js"]
