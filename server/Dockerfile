# Lodestar: the website is built first, then served by the server. Node 24 runs the
# server's TypeScript directly, so the server itself has no build step.
FROM node:24-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

FROM node:24-alpine
# flac decodes a few seconds of a song for the FLAC check (spectrum.ts); flac, mpg123 and faad
# decode whole songs to measure their loudness for even volume (level.ts). All tiny.
RUN apk add --no-cache flac mpg123 faad2
WORKDIR /app
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY server/src ./src
COPY --from=web /web/dist ./public
ENV NODE_ENV=production DATA_DIR=/data PORT=3000 WEB_DIR=public
USER node
EXPOSE 3000
HEALTHCHECK --interval=60s --timeout=10s --start-period=20s \
  CMD wget -qO- http://127.0.0.1:3000/api/health >/dev/null || exit 1
CMD ["node", "--disable-warning=ExperimentalWarning", "src/main.ts"]
