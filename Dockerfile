# PM-TU production image — Linux Node matching Next 15.5 engines
# (^18.18.0 || ^19.8.0 || >=20). The Mac host runs Node 24.18.0.
#
# Build happens INSIDE this image on Linux. Do not COPY .next or node_modules
# from a Mac (wrong arch, and they fill the disk). .dockerignore excludes both.
#
# Runtime is the repo's real start path: node scripts/pm-tu-serve.mjs
# (Next { dev: false } cluster, same as `next start`). Not `output: 'standalone'`.

FROM node:24-bookworm-slim AS deps
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NPM_CONFIG_AUDIT=false \
    NPM_CONFIG_FUND=false
COPY package.json package-lock.json ./
RUN npm ci

FROM node:24-bookworm-slim AS builder
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1 \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    NODE_ENV=production \
    PM_TU_PERSISTENCE=off
# Baked into the client bundle — set at image build (compose build.args).
ARG NEXT_PUBLIC_APP_URL=http://127.0.0.1:3000
ENV NEXT_PUBLIC_APP_URL=$NEXT_PUBLIC_APP_URL
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npm run build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    NEXT_MANUAL_SIG_HANDLE=true \
    PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PM_TU_HOST=0.0.0.0 \
    PM_TU_PORT=3000 \
    DATA_BACKEND=postgres \
    PM_TU_REQUIRE_PG=1 \
    AUTH_MODE=local \
    PM_TU_TLS=0 \
    JAVA_HOME=/usr/lib/jvm/default-java
# JRE: MPXJ .mpp convert (vendor/mpxj-convert.jar), same role as JAVA_HOME on the Mac.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates default-jre-headless \
  && rm -rf /var/lib/apt/lists/* \
  && mkdir -p /app/.data \
  && chown node:node /app/.data
COPY --from=builder --chown=node:node /app /app
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=5 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "scripts/pm-tu-serve.mjs"]
