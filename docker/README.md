# PM-TU on Ubuntu 26.04 (Docker)

**Production** on the dedicated host (`10.1.1.40`, Portainer CE, host **:3001**) is documented in [`PORTAINER_DEPLOYMENT.md`](../PORTAINER_DEPLOYMENT.md) and uses `docker-compose.production.yml`. This file is the **local / Cursor** compose path (host :3000).

Build and run on the Linux host. **Do not copy `.next` or `node_modules` from a Mac.** Those are Darwin/arm artifacts; the image builds them on Linux.

The Mac is a client only. During testing, HTTPS/Caddy stays off (`PM_TU_TLS=0`) so other devices can log in over HTTP without a CA.

## Host vs container

| On the Ubuntu host | Inside Docker |
| --- | --- |
| Docker Engine + Compose plugin | `app` — Node 24, `node scripts/pm-tu-serve.mjs` (Next `{ dev: false }` cluster, same as `next start`) |
| Git clone of this repo | `postgres:16` — SQL source of truth (`DATA_BACKEND=postgres`, `PM_TU_REQUIRE_PG=1`) |
| `.env` (copied from `.env.example`, not from a Mac `.env.postgres`) | Named volume `pm-tu-pgdata` |
| Browser / office LAN → host `:3000` | App publishes `3000`. Postgres is Docker-network only (hostname `postgres:5432`). |
| `git pull` then rebuild the image | Linux `npm ci` + `npm run build` happen **in the image**, never on the Mac |

Do **not** scp or rsync Mac `.next`, `node_modules`, `.env`, `.env.postgres`, or `certs/` onto Ubuntu.

Workers size from the container’s CPU cores; the Postgres pool sizes from RAM / `max_connections`. There is no software login cap.

## 1. Docker Engine

On the Ubuntu 26.04 host (official Engine, not the `docker.io` snap):

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker "$USER"
```

Log out and back in so `docker` works without `sudo`. Check: `docker compose version`.

## 2. Clone

```bash
git clone https://github.com/Devon-QD/Project-Management.git pm-tu
cd pm-tu
```

## 3. Env

```bash
cp .env.example .env
nano .env
```

Set at least:

- `PM_TU_PG_PASSWORD` — `openssl rand -hex 32` (alphanumeric; avoid `@` `:` in the URL)
- `AUTH_SECRET` — another `openssl rand -hex 32`
- `NEXT_PUBLIC_APP_URL` — `http://<ubuntu-lan-ip>:3000` so other devices can reach the app
- Leave `AUTH_MODE=local`, `PM_TU_TLS=0`, `DATA_BACKEND=postgres`, `PM_TU_REQUIRE_PG=1`

Compose **overrides** `DATABASE_URL` to `postgresql://pmtu:…@postgres:5432/pmtu`. Do not point it at a Mac `127.0.0.1:5433`.

Never commit `.env`, `.env.postgres`, or `certs/`.

## 4. Compose up

```bash
docker compose up -d --build
```

The first build runs `npm ci` and `next build` **inside** the Linux image. Wait until `docker compose ps` shows `app` healthy, then:

```bash
curl -fsS http://127.0.0.1:3000/api/health
```

Expect `sql_sot: true`, `backend: postgres`, `tls: false`. Open `http://<ubuntu-lan-ip>:3000` from a client.

Postgres has **no** LAN port. If the host itself needs `psql` / `pg_dump`, add this under `postgres` in `docker-compose.yml` (loopback only):

```yaml
ports:
  - "127.0.0.1:5433:5432"
```

Or dump without a host port: `docker compose exec postgres pg_dump -U pmtu pmtu`.

Caddy stays off (`--profile tls` is not used). Re-enable TLS only at production launch on a stable host.

## 5. Rebuild after `git pull`

```bash
git pull
docker compose up -d --build
```

That rebuilds the app image on Linux. Postgres data stays in `pm-tu-pgdata`. Do not `docker compose down -v` unless you intend to wipe the database.

## 6. Develop in the container

Bind-mount the repo and keep **Linux** `node_modules` in a named volume (never a Mac copy):

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml run --rm app npm ci
docker compose -f docker-compose.yml -f docker-compose.dev.yml up
```

`docker-compose.dev.yml` mounts `.:/app` and `pm-tu-node-modules:/app/node_modules`, then runs `next dev --turbopack` on `:3000`. First `npm ci` fills the volume. After that, edit files on the Ubuntu host; Next reloads in the container.

To go back to the production cluster image: `docker compose up -d --build` (without the dev overlay).
