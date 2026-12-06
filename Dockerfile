# syntax=docker/dockerfile:1.7

# ---- build: install everything, build shared + server + web ----
# Full image ships python3/make/g++ needed to compile better-sqlite3
FROM node:22-bookworm AS build
RUN corepack enable
WORKDIR /src

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
  pnpm install --frozen-lockfile

COPY packages packages
COPY apps apps
RUN pnpm build
# Self-contained production copy of the server with only runtime deps
RUN --mount=type=cache,id=pnpm,target=/root/.local/share/pnpm/store \
  pnpm --filter @quire/server --prod deploy --legacy /out/server \
  && cp -r apps/web/dist /out/web

# ---- runtime ----
FROM node:22-bookworm-slim
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    QUIRE_DATA_DIR=/data \
    QUIRE_WEB_DIST=/app/web
WORKDIR /app
COPY --from=build /out/server /app/server
COPY --from=build /out/web /app/web
COPY --chmod=755 docker/entrypoint.sh /usr/local/bin/quire-entrypoint
RUN mkdir -p /data && chown node:node /data
# Starts as root only to fix the owner of /data, then drops to PUID:PGID (default node, 1000:1000)
ENV PUID=1000 PGID=1000 HOME=/home/node
VOLUME ["/data"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
ENTRYPOINT ["quire-entrypoint"]
CMD ["node", "server/dist/index.js"]
