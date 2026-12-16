# syntax=docker/dockerfile:1.7
# Build from the repository root: docker build -f apps/api/Dockerfile .
FROM node:25-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @kc/api --include-workspace-root=false --ignore-scripts=false
COPY tsconfig.base.json ./
COPY packages/shared packages/shared
COPY apps/api apps/api
RUN npm run build --workspace @kc/api \
 && npm prune --omit=dev --workspace @kc/api

FROM node:25-alpine AS runtime
ENV NODE_ENV=production
# The runtime never installs packages: remove npm, npx and corepack (and their
# bundled dependencies) to shrink the attack surface, and apply OS patches.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
 && mkdir -p /data/storage && chown node:node /data/storage && chmod 700 /data/storage
WORKDIR /app
# Run as the unprivileged "node" user; files are read-only for it.
COPY --from=build --chown=root:root /repo/node_modules ./node_modules
COPY --from=build --chown=root:root /repo/apps/api/dist ./dist
COPY --from=build --chown=root:root /repo/apps/api/package.json ./package.json
USER node
EXPOSE 4000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/health/live || exit 1
CMD ["node", "--enable-source-maps", "dist/server.js"]
