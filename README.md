# PM-TU

Construction project management platform (Trinidad & Tobago).

Base currency **TTD** · Timezone `America/Port_of_Spain` · Spec: [`docs/SPEC.md`](docs/SPEC.md)

## Stack so far

| Phase                                                                          | Status      |
| ------------------------------------------------------------------------------ | ----------- |
| **0.1** Foundation (Next.js 15, TS strict, Tailwind, shadcn, ESLint, Prettier) | Done        |
| **0.2** Supabase local CLI, env, clients, IP/UA forwarding                     | Done        |
| 0.3 Design system / AppShell                                                   | Not started |
| 0.4 CI, Sentry, TanStack Query, Inngest                                        | Not started |

## Local development

```bash
npm install
cp .env.example .env.local   # or use the committed local defaults pattern below
```

### Supabase (local)

Requires **Docker Desktop** or **Podman** on your machine.

```bash
npm run supabase:start       # first run pulls images
npm run supabase:status      # copy API URL + anon + service_role into .env.local
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Stop local stack: `npm run supabase:stop`.

`.env.local` ships with the well-known Supabase **local demo** JWT keys pointed at `http://127.0.0.1:54321`. After `supabase start`, confirm with `supabase status` and replace if your CLI prints different values.

### Scripts

| Script                    | Purpose                           |
| ------------------------- | --------------------------------- |
| `npm run dev`             | Dev server (Turbopack)            |
| `npm run build`           | Production build                  |
| `npm run start`           | Serve production build            |
| `npm run lint`            | ESLint                            |
| `npm run typecheck`       | TypeScript (`tsc --noEmit`)       |
| `npm run format`          | Prettier write                    |
| `npm run format:check`    | Prettier check                    |
| `npm run supabase:start`  | Start local Supabase              |
| `npm run supabase:stop`   | Stop local Supabase               |
| `npm run supabase:status` | Print local URLs/keys             |
| `npm run supabase:reset`  | Reset DB + re-run migrations/seed |

## Key paths

| Path                         | Role                                      |
| ---------------------------- | ----------------------------------------- |
| `docs/SPEC.md`               | Master build specification                |
| `.cursor/rules/project.mdc`  | Cursor always-on project rules            |
| `.env.example`               | Documented env placeholders               |
| `supabase/config.jsonc`      | Local Supabase CLI config                 |
| `supabase/migrations/`       | SQL migrations (from Phase 1)             |
| `src/lib/supabase/client.ts` | Browser client (anon)                     |
| `src/lib/supabase/server.ts` | Server client (anon + cookies + IP/UA)    |
| `src/lib/supabase/admin.ts`  | Service-role admin (server-only)          |
| `src/lib/request-context.ts` | IP, UA, geo, request id helpers           |
| `src/middleware.ts`          | Session refresh + IP/UA header forwarding |
| `src/modules/`               | Feature modules (from Phase 1)            |

## How to test Phase 0.2

1. `npm run typecheck && npm run lint && npm run build`
2. With Docker: `npm run supabase:start` then `npm run supabase:status`
3. `npm run dev` — home page loads; middleware sets `x-client-ip` / `x-client-user-agent` / `x-request-id`
4. In a Server Action later: `import { getRequestContext } from "@/lib/request-context"` and log IP/UA
5. Confirm `createAdminClient` cannot be imported from a Client Component (`server-only` guard)
