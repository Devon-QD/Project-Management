# PM-TU production on Ubuntu + Portainer CE

Dedicated host: Ubuntu Server 26.04, **10.1.1.40**, 16 vCPU / 16 GB. Docker Engine, Compose plugin, and Portainer CE are already installed. GitHub `Devon-QD/Project-Management` is connected in Portainer.

Office URL (TLS off until launch): **http://10.1.1.40:3001**

**Host firewall:** UFW default deny incoming; TCP `22` / `3001` / `9443` allowed from RFC1918 only (`10/8`, `172.16/12`, `192.168/16`), plus `DOCKER-USER` rules for published Docker ports. See [`docs/host-firewall.md`](docs/host-firewall.md) for verify steps, VPN CIDR add-on, lockout recovery, and URL/login notes when the host moves sites.

This is Next.js + Postgres 16 SQL source of truth + a Node cluster (`AUTH_MODE=local`). **Two containers only:** `app` and `postgres:16`. There is no Caddy in this stack, no Supabase service, no Inngest container, and no MPXJ sidecar (Java runs **inside** the app image). LISTEN/NOTIFY, digest timers, uploads, and notifications all run in the app process.

Local Cursor / Mac compose stays `docker-compose.yml` (host :3000). Do not deploy that file in Portainer, and do not `docker compose up` it on the Mac while the office app is running.

## Compose files

| File | Role |
| --- | --- |
| `docker-compose.production.yml` | Portainer Git stack. App + Postgres. Host **3001** → container 3000. |
| `docker-compose.yml` | Local Cursor / Mac. Host 3000. Leave it alone on the Mac. |
| `docker-compose.dev.yml` | Bind-mount overlay. **Not** for Portainer (do not add as Additional paths). |
| `Dockerfile` | linux/amd64 multi-stage. `CMD node scripts/pm-tu-serve.mjs`. |
| `.env.production.example` | Names for Portainer **Load variables**. No secrets. |

## Named volumes (never wipe)

| Docker volume name | Mount | Contents |
| --- | --- | --- |
| `pm-tu-pgdata` | `/var/lib/postgresql/data` | Postgres 16 SQL SoT |
| `pm-tu-data` | `/app/.data` | Uploads (`files/`), `secrets.key`, `backup.token` |

Both are `external: false` so the first deploy creates them. They **survive** container recreate / Git rebuild. They are **deleted** by `docker compose down -v` or Portainer **Remove → Remove unused volumes**. Never do that.

PR 13’s local compose had **no** upload volume; a Portainer recreate would wipe files. Production compose mounts `pm-tu-data` at `/app/.data`.

## 1. New stack from Git

1. Open Portainer (typical CE URL `https://10.1.1.40:9443`).
2. Select this machine’s **local Docker** environment (not Swarm, not Edge).
3. **Stacks → Add stack**.
4. **Name:** `pm-tu`.
5. **Build method:** **Git Repository**.
6. Fill in:

   | Field | Value |
   | --- | --- |
   | Source | Connected GitHub source for `Devon-QD/Project-Management` |
   | Skip TLS verification | Off |
   | Repository reference | `refs/heads/cursor/ubuntu-docker-f7bf` until this PR is merged, then `refs/heads/main` |
   | Compose path | `docker-compose.production.yml` (repo root, no `./`) |
   | Additional paths | **Empty** — do not add `docker-compose.yml` or `docker-compose.dev.yml` |
   | GitOps updates | On |
   | Mechanism | **Polling**, fetch interval **5m** |
   | Re-pull image | On if available (refreshes `postgres:16`; the app image is rebuilt from Git) |
   | Force redeployment | Off |
   | Enable relative path volumes | **Off** |

7. **Environment variables** — **Load variables from .env file** using a file created **on Ubuntu** from `.env.production.example` (Portainer writes `stack.env`). Or add names one by one. Do not paste a Mac `.env` / `.env.postgres`.
8. Set `NEXT_PUBLIC_APP_URL=http://10.1.1.40:3001` **before the first Deploy** — it is a **build ARG** baked into the client bundle.
9. If leftover CLI containers are named `pm-tu-app` / `pm-tu-postgres`, remove those containers **without** `-v` first (`docker rm -f pm-tu-app pm-tu-postgres`).
10. **Deploy the stack.** First run clones the repo and builds the Linux image. Wait until `app` is healthy.

```bash
curl -fsS http://10.1.1.40:3001/api/health
curl -fsS http://10.1.1.40:3001/api/ready
```

Expect health JSON `sql_sot: true`, `backend: postgres`, `tls: false`, `live.listening: true`. `/api/ready` is HTTP 200 only when those are true (Portainer uses it as the container healthcheck). Office URL: http://10.1.1.40:3001

Postgres has **no** host port. App DSN host is Docker DNS `postgres:5432`. Optional loopback only (never `0.0.0.0`):

```yaml
ports:
  - "127.0.0.1:5433:5432"
```

## 2. Environment variables (names only)

Generate secrets **on Ubuntu**:

```bash
openssl rand -hex 32   # AUTH_SECRET
openssl rand -hex 32   # PM_TU_PG_PASSWORD  (hex only — no @ :)
openssl rand -hex 32   # PM_TU_SECRETS_KEY
```

### Required before first deploy

| Name | Value |
| --- | --- |
| `NEXT_PUBLIC_APP_URL` | `http://10.1.1.40:3001` (build ARG **and** runtime) |
| `PM_TU_ACTION_ORIGINS` | `10.1.1.40` |
| `PM_TU_TLS` | `0` |
| `AUTH_MODE` | `local` |
| `AUTH_SECRET` | required — no in-source HMAC fallback when `PM_TU_REQUIRE_PG=1` |
| `POSTGRES_USER` | `pmtu` |
| `POSTGRES_DB` | `pmtu` |
| `PM_TU_PG_PASSWORD` | Ubuntu-generated hex |
| `DATA_BACKEND` | `postgres` |
| `PM_TU_REQUIRE_PG` | `1` |
| `PM_TU_WORKERS` | **`8`** (cap 6–8 on 16 GiB; live idle RSS ~620–974 MiB/worker) |
| `PM_TU_PG_MAX_CONNECTIONS` | **`200`** |
| `PM_TU_PG_POOL_MAX` | **`20`** (8×20 pool + 8 LISTEN + 20 reserved = 188 < 200) |
| `PM_TU_SECRETS_KEY` | 64 hex chars, stable across redeploys |

Keep `AUTH_SECRET` and `PM_TU_SECRETS_KEY` stable or sessions / org secrets break.

### Do not set

| Name | Why |
| --- | --- |
| `DATABASE_URL` | Compose forces `postgresql://…@postgres:5432/pmtu`. A Mac `127.0.0.1:5433` DSN breaks the app. |
| `COMPOSE_PROFILES` | Would try to start Caddy/`tls`. |
| `NEXT_PUBLIC_SUPABASE_*` / `SUPABASE_SERVICE_ROLE_KEY` | Leftover. `AUTH_MODE=local`; no Supabase container. |
| `INNGEST_*` | No Inngest container. Local digest timer still runs. |

Compose uses `env_file: stack.env` so Portainer UI variables reach the containers. A gitignored `.env` is **not** in the Git clone.

## 3. Schema, seed, first boot

The app applies DDL on boot (`ensureSchema` / `migrate`). No migrate container, no `supabase db reset`.

- Empty database → one-time first-empty demo seed may run.
- Any live rows → **never** inserts QSL / CAP / CMU / DEMO (`PM_TU_REQUIRE_PG=1`).

If migrating Mac data: **stop the app, restore, then start the app** so restore replaces any first-empty seed (§5).

## 4. Redeploy without data loss

**Stacks → pm-tu → Pull and redeploy** (GitOps polling every 5m does the same).

Never:

- `docker compose down -v`
- **Remove** the stack with **Remove unused volumes**
- `docker volume rm pm-tu-pgdata` / `pm-tu-data` / `docker volume prune`

If the app is stuck, stop/start **app** only. Leave Postgres and both volumes alone.

Changing `NEXT_PUBLIC_APP_URL` requires a **rebuild**, not only a container restart.

## 5. Mac → Ubuntu migration (never delete Mac data)

Live Mac SoT is Docker Postgres **`pm-tu-postgres`** (image `postgres:16`), historically published on host **5433**, volume Docker name **`pm-tu_pm-tu-pgdata`**. Uploads are on the Mac disk, not in a Docker volume. Do **not** stop or recreate the Mac stack. Do **not** dump **`local-postgres`** on **5432**. Do **not** copy certs, `.env*`, `.next`, `node_modules`, or `.data/pglite`.

### 5a. Dump on the Mac (app can stay up)

Host has no `pg_dump`. Dump inside the container (local socket is `trust` — no password on argv):

```bash
docker exec pm-tu-postgres pg_dump \
  -U pmtu -d pmtu \
  --no-owner --no-acl \
  --format=custom --compress=6 \
  --file=/tmp/pmtu.dump
docker cp pm-tu-postgres:/tmp/pmtu.dump "$HOME/pmtu.dump"
docker exec pm-tu-postgres rm -f /tmp/pmtu.dump

mkdir -p "$HOME/pmtu-migrate"
rsync -a "$HOME/Projects/pm-tu/.data/files/" "$HOME/pmtu-migrate/files/"
```

If Mac disk is tight (89%), stream to Ubuntu instead of writing a second copy under `~/Projects/pm-tu/backups/`. Leave Mac data in place.

### 5b. Restore on Ubuntu

Deploy the Portainer stack so volumes exist, then:

```bash
docker stop pm-tu-app

docker cp "$HOME/pmtu.dump" pm-tu-postgres:/tmp/pmtu.dump
docker exec -t pm-tu-postgres pg_restore \
  -U pmtu -d pmtu \
  --clean --if-exists --no-owner --no-acl \
  /tmp/pmtu.dump
docker exec pm-tu-postgres rm -f /tmp/pmtu.dump

docker run --rm \
  -v pm-tu-data:/data \
  -v "$HOME/pmtu-migrate/files:/src:ro" \
  alpine:3.20 sh -c 'mkdir -p /data/files && cp -a /src/. /data/files/ && chown -R 1000:1000 /data'

docker start pm-tu-app
curl -fsS http://127.0.0.1:3001/api/ready
```

`--clean` drops first-empty demo rows. Ubuntu `PM_TU_PG_PASSWORD` stays the volume’s first-init password (the dump does not rewrite the role). Generate **new** `AUTH_SECRET` on Ubuntu (Mac sessions will not carry over).

Row counts to match after restore (Mac inspect 28 Nov 2026 ~1:15 PM America/Port_of_Spain): users 6, projects 41, tasks 2423, file_objects 15, documents 3, audit_log ~1.87M.

## 6. Ongoing backup (Ubuntu)

**On-box only as primary.** This host moves between sites; dumps must live on the server disk at `/var/backups/pm-tu`. When a USB disk or NAS is available, copy off-box (secondary). Never rely on a Mac or a remote machine that is offline when the server is at the other location.

`npm run db:backup` / `db:restore` and `backups/*.tar.gz` are **PGlite** — they cannot restore this Docker Postgres database.

### 6a. Daily cron script

Script (repo): `scripts/ops/pm-tu-pg-backup.sh`  
Installed on host: `/usr/local/sbin/pm-tu-pg-backup.sh`

Behaviour:

- `docker exec` into `pm-tu-postgres`; reads `POSTGRES_USER` / `POSTGRES_DB` from the container env (no password on argv; local socket is trust).
- Writes custom-format dump: `/var/backups/pm-tu/pmtu-YYYYMMDDTHHMMSSZ.dump`
- Verifies with `pg_restore -l` (does not restore into the live DB)
- Retention: **14 days** (`PM_TU_BACKUP_RETENTION_DAYS`)
- Uploads volume tar, on by default (`PM_TU_BACKUP_UPLOADS=0` skips): `pm-tu-data` → `pm-tu-data-*.tar.gz`
- Writes the result to `backup-status.json` in the `pm-tu-data` volume. The app shows it on Settings → Updates and tells the Admins each morning while backups fail or are more than 30 hours old (1.55.0). The installed copy must be refreshed (below) for this to work.
- Log: `/var/log/pm-tu-backup.log`

One-shot / manual:

```bash
sudo /usr/local/sbin/pm-tu-pg-backup.sh
# or from the repo (same script):
sudo ./scripts/ops/pm-tu-pg-backup.sh
```

Cron (root, daily 02:15 UTC — adjust if needed):

```cron
15 2 * * * /usr/local/sbin/pm-tu-pg-backup.sh >>/var/log/pm-tu-backup.log 2>&1
```

Install / refresh the installed copy after editing the repo script:

```bash
sudo install -m 750 -o root -g root scripts/ops/pm-tu-pg-backup.sh /usr/local/sbin/pm-tu-pg-backup.sh
sudo mkdir -p /var/backups/pm-tu && sudo chmod 700 /var/backups/pm-tu
sudo touch /var/log/pm-tu-backup.log && sudo chmod 640 /var/log/pm-tu-backup.log
```

Devon can run the same script if in the `docker` group and permitted to write `/var/backups/pm-tu` (root cron is the default).

### 6b. Off-box copy (when USB / NAS is plugged in)

Primary stays on `/var/backups/pm-tu`. When travelling or docked:

```bash
# USB example (mount first)
sudo rsync -a --delete /var/backups/pm-tu/ /media/$USER/pm-tu-backups/

# NAS example
rsync -a --delete /var/backups/pm-tu/ nas::pm-tu-backups/
```

Uploads alone (without enabling daily tar):

```bash
docker run --rm -v pm-tu-data:/data:ro -v /var/backups/pm-tu:/out alpine:3.20 \
  tar -czf /out/pm-tu-data-$(date -u +%Y%m%dT%H%M%SZ).tar.gz -C /data .
```

### 6c. Restore (production — destructive to current DB rows)

**Never** `docker compose down -v` or delete `pm-tu-pgdata` / `pm-tu-data`. Restore into the existing Postgres volume with `pg_restore --clean --if-exists`.

```bash
DUMP=/var/backups/pm-tu/pmtu-YYYYMMDDTHHMMSSZ.dump   # pick a real file
sudo docker stop pm-tu-app

sudo docker cp "$DUMP" pm-tu-postgres:/tmp/pmtu-restore.dump
sudo docker exec -t pm-tu-postgres pg_restore \
  -U pmtu -d pmtu \
  --clean --if-exists --no-owner --no-acl \
  /tmp/pmtu-restore.dump
sudo docker exec pm-tu-postgres rm -f /tmp/pmtu-restore.dump

# Optional: restore uploads from a volume tar (overwrites files in pm-tu-data)
# TAR=/var/backups/pm-tu/pm-tu-data-YYYYMMDDTHHMMSSZ.tar.gz
# sudo docker run --rm -v pm-tu-data:/data -v "$(dirname "$TAR"):/in:ro" alpine:3.20 \
#   sh -c 'cd /data && tar -xzf /in/'"$(basename "$TAR")"

sudo docker start pm-tu-app
curl -fsS http://127.0.0.1:3001/api/ready
```

`--clean` drops objects then recreates from the dump. Role password stays the volume’s first-init password.

### 6d. Safe restore drill (throwaway — does not touch live volumes)

Verify a dump file without touching `pm-tu-pgdata`:

```bash
DUMP=/var/backups/pm-tu/pmtu-….dump
sudo docker exec -i pm-tu-postgres pg_restore -l <"$DUMP" | head
```

Full restore into a **temporary** Postgres container (anonymous volume; removed with the container):

```bash
DUMP=/var/backups/pm-tu/pmtu-….dump
sudo docker run -d --name pm-tu-restore-drill \
  -e POSTGRES_USER=pmtu -e POSTGRES_PASSWORD=drill -e POSTGRES_DB=pmtu \
  postgres:16
# wait until ready:
until sudo docker exec pm-tu-restore-drill pg_isready -U pmtu -d pmtu; do sleep 1; done
sudo docker cp "$DUMP" pm-tu-restore-drill:/tmp/pmtu.dump
sudo docker exec -t pm-tu-restore-drill pg_restore \
  -U pmtu -d pmtu --no-owner --no-acl /tmp/pmtu.dump
sudo docker exec pm-tu-restore-drill psql -U pmtu -d pmtu -c \
  "select count(*) as users from users; select count(*) as projects from projects;"
sudo docker rm -f pm-tu-restore-drill   # drops only the drill container + its anon volume
```

Do **not** attach `pm-tu-pgdata` or `pm-tu-data` to the drill container.

## 7. Git-build vs prebuilt

**Git-build (default):** Portainer clones this repo and runs `build:`. Context is the clone root. `.dockerignore` excludes `.next`, `node_modules`, `.env*`, certs, `.data`.

**Prebuilt:** on Ubuntu (not the Mac): `docker compose -f docker-compose.production.yml build`, then set `PM_TU_APP_IMAGE`.

## 8. Remaining blockers

- Image build is **not** run on the Mac (disk ~89%). Portainer on Ubuntu must build linux/amd64.
- **16 workers on 16 GiB will OOM** (idle RSS ~620–974 MiB each). Stack default is **8** workers / pool **20** / `max_connections` **200**. Do not raise workers to 16.
- Report PDF needs Playwright Chromium in the image. If `npx playwright install` is skipped, `/api/reports/.../pdf` returns **503**; browser Print still works.
- First-empty demo users (`@pm-tu.local`) exist only on an empty DB. Live Postgres never re-inserts them (`allowDemoSeed` gate in `local-users.ts`). Rotate any leftover QA passwords before office use.
- TLS/Caddy stays off. Do not set `COMPOSE_PROFILES`.

## 9. Upgrade notes — reliability / multi-user release

Nothing to migrate by hand; new columns/tables are created on boot.

- **Passwords** are now scrypt. Existing users keep signing in with their current password; the hash upgrades on their next login.
- **Admin resets** issue a random one-time password (shown once to the admin). The user must set their own at `/account/password`. Anyone who signs in with `Password123!` on this server is forced to change it.
- **2FA**: when org 2FA is on, the `123456` QA code no longer works here. Users without an authenticator are walked through setup on their next sign-in.
- **Server Action origins**: `next.config.ts` no longer hard-codes `10.1.5.37`, `Mac.local`, etc. Put every address people use in `PM_TU_ACTION_ORIGINS`.
- **Live updates**: one stream per browser (shared by all tabs) instead of two per tab, so many open tabs no longer stall page loads.
- **Workers stay in sync**: `collection_generations` tracks writes; each worker reloads only what changed. `PM_TU_SOT_IDLE_MS` (default 60 s) controls how long an idle worker keeps shared tables in RAM.
- **Backups**: `pm-tu-pg-backup.sh` now includes the uploads volume by default (`PM_TU_BACKUP_UPLOADS=0` to skip) and copies to `PM_TU_BACKUP_OFFSITE_DIR` when that disk is mounted. Check a backup monthly with:

  ```bash
  sudo ./scripts/ops/pm-tu-restore-test.sh
  ```

- **HTTPS (optional)**: add `COMPOSE_PROFILES=tls`, place `certs/lan.pem` + `certs/lan-key.pem` (mkcert for 10.1.1.40) next to the compose file, install the mkcert root CA on each device, then set `PM_TU_TLS=1` and `NEXT_PUBLIC_APP_URL=https://10.1.1.40` and rebuild.

