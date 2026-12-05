# syntax=docker/dockerfile:1
# PM-TU production image — linux/amd64, Node matching package.json engines
# (Next 15.5: ^18.18.0 || ^19.8.0 || >=20).
#
# Build happens INSIDE this image. .dockerignore excludes .next and
# node_modules so Darwin artifacts never enter the context.
#
# Start path is the real one: node scripts/pm-tu-serve.mjs
# (Next { dev: false } cluster, same as `next start`). Not standalone.

FROM --platform=linux/amd64 node:24-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_FUND=false
COPY package.json package-lock.json ./
RUN npm ci

FROM --platform=linux/amd64 node:24-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NODE_ENV=production \
    PM_TU_PERSISTENCE=off
ARG NEXT_PUBLIC_APP_URL=http://10.1.1.40:3001
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM --platform=linux/amd64 node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    NEXT_MANUAL_SIG_HANDLE=true \
    PLAYWRIGHT_BROWSERS_PATH=/ms-playwright \
    PM_TU_HOST=0.0.0.0 \
    PM_TU_PORT=3000 \
    PORT=3000 \
    DATA_BACKEND=postgres \
    PM_TU_REQUIRE_PG=1 \
    AUTH_MODE=local \
    PM_TU_TLS=0 \
    PM_TU_DATA_DIR=/app/.data \
    PM_TU_BACKUP_DIR=/app/.data/backups \
    JAVA_HOME=/opt/java/openjdk \
    PATH=/opt/java/openjdk/bin:$PATH
# JRE is in-process MPXJ (.mpp → MSPDI), not a separate compose service.
# vendor/mpxj-convert.jar needs Java 21; Bookworm's default-jre is only 17
# (UnsupportedClassVersionError), so copy the Temurin 21 JRE instead.
COPY --from=eclipse-temurin:21-jre /opt/java/openjdk /opt/java/openjdk
# Playwright Chromium is the report PDF engine. If this RUN fails, PDF
# /api/reports/.../pdf returns 503 (browser Print still works).
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /app/.data/files /app/.data/backups /ms-playwright \
  && chown -R node:node /app/.data /ms-playwright
COPY --from=builder --chown=node:node /app /app
USER root
RUN npx playwright install --with-deps chromium \
  && chown -R node:node /ms-playwright \
  || echo "[pm-tu] playwright chromium missing; PDF export 503 until browsers are installed"
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=120s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/ready').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "scripts/pm-tu-serve.mjs"]
