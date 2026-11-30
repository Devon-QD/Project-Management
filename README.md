# PM-TU

Construction project management platform (Trinidad & Tobago).

Base currency **TTD** · Timezone `America/Port_of_Spain` · Spec: [`docs/SPEC.md`](docs/SPEC.md)

## How it runs

| Piece        | What it is                                                                                                                                                        |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| App          | Next.js 15 (App Router, React 19, TypeScript strict, Tailwind, shadcn/ui)                                                                                         |
| Server       | `scripts/pm-tu-serve.mjs` — Node cluster, one Next server per worker (`PM_TU_WORKERS`)                                                                            |
| Database     | Postgres 16 (Docker). PGlite under `.data/` only for tests / solo dev                                                                                             |
| Auth         | Local accounts (`AUTH_MODE=local`): scrypt-hashed passwords, HMAC-signed session cookie, server-side session revocation, lockout + rate limits, optional TOTP 2FA |
| Live updates | Postgres `LISTEN/NOTIFY` between workers → one Server-Sent Events stream per **browser** (shared across tabs)                                                     |
| Deploy       | Portainer stack `docker-compose.production.yml` — see [`PORTAINER_DEPLOYMENT.md`](PORTAINER_DEPLOYMENT.md)                                                        |

Supabase files (`supabase/`, `src/lib/supabase/`) are leftovers from the first phase. Production does not use Supabase; the SQL migrations in `supabase/migrations` are reference only.

### Data layer (read before changing stores)

Feature stores in `src/modules/*/store.ts` keep rows in process memory (`persistentArray` / `persistentMap` in `src/lib/persistence/state.ts`). The sync engine (`src/lib/persistence/sync.ts`) diffs memory against Postgres and writes changes in one transaction per flush.

With several workers, each one has its own memory copy:

- Every committed write bumps a per-collection counter in `collection_generations`.
- Before a save (`preparePgRequest`) and on each page render (`ensureSqlSotHydrated`), a worker reads those counters and reloads **only** the collections another worker changed.
- Heavy collections (`SQL_SOT_KEYS`) are dropped from an idle worker after `PM_TU_SOT_IDLE_MS` (default 60 s) to save RAM.
- Edit forms send the version / `updated_at` / original values they loaded; actions return `conflict` if someone else saved first (`src/lib/live/conflict.ts`).

Tables are created from `src/lib/persistence/schema.ts` at boot (`ensureSchema`).

## Local development

```bash
npm install
cp .env.example .env.local
npm run dev            # http://127.0.0.1:3001, PGlite in .data-dev/
```

No Node on the host? Run the checks in Docker:

```bash
docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PWD":/app -w /app node:22-bookworm sh -c "npx tsc --noEmit && npx vitest run"
```

### Scripts

| Script                                        | Purpose                                                             |
| --------------------------------------------- | ------------------------------------------------------------------- |
| `npm run dev` / `build` / `prod:serve`        | App                                                                 |
| `npm run lint` / `typecheck` / `format:check` | Quality                                                             |
| `npm run test`                                | Vitest unit tests (MPXJ tests need Java)                            |
| `npm run test:e2e`                            | Playwright + axe smoke                                              |
| `npm run qa:capacity`                         | Multi-user LAN / VPN capacity probe                                 |
| `scripts/ops/pm-tu-pg-backup.sh`              | Daily Postgres + uploads backup (cron on the server)                |
| `scripts/ops/pm-tu-restore-test.sh`           | Restores the newest backup into a throwaway container and checks it |

## Security notes

- Passwords: scrypt (`src/lib/auth/password.ts`). Legacy SHA-256 hashes are upgraded on the next successful login.
- Admin-created or reset passwords are one-time on live databases (`PM_TU_REQUIRE_PG=1`): the user must choose a new one at `/account/password`.
- 2FA on live databases requires a real authenticator; the `123456` QA code only works on dev / test benches or with `PM_TU_LOCAL_MFA_BYPASS=1`.
- Login and 2FA attempts are rate-limited per worker (`src/lib/rate-limit.ts`) on top of account lockout.
- Server Action origins come from `NEXT_PUBLIC_APP_URL` and `PM_TU_ACTION_ORIGINS` (comma-separated). Add every hostname/IP users type in the browser.
- HTTPS: enable the `tls` compose profile (Caddy) and set `PM_TU_TLS=1` — see `PORTAINER_DEPLOYMENT.md`.
