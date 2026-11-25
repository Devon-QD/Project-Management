# PM-TU

Construction project management platform (Trinidad & Tobago).

Base currency **TTD** · Timezone `America/Port_of_Spain` · Spec: [`docs/SPEC.md`](docs/SPEC.md)

## Stack so far

| Phase                                                                          | Status |
| ------------------------------------------------------------------------------ | ------ |
| **0.1** Foundation (Next.js 15, TS strict, Tailwind, shadcn, ESLint, Prettier) | Done   |
| **0.2** Supabase local CLI, env, clients, IP/UA forwarding                     | Done   |
| **0.3** Design system, AppShell, §6.5 components, branded errors               | Done   |
| **0.4** CI, Sentry, TanStack Query, Inngest, preview/Vercel config             | Done   |

Phase 0 ✅ _Done when (local):_ branded empty app runs; CI workflow ready; Lighthouse budgets configured (run when Chrome available).

## Local development

```bash
npm install
cp .env.example .env.local
npm run supabase:start   # needs Docker/Podman
npm run dev
```

Optional Inngest Dev Server: `npm run inngest:dev` (with `npm run dev` already running).

### Scripts

| Script                                        | Purpose                      |
| --------------------------------------------- | ---------------------------- |
| `npm run dev` / `build` / `start`             | App                          |
| `npm run lint` / `typecheck` / `format:check` | Quality                      |
| `npm run test`                                | Vitest unit tests            |
| `npm run test:e2e`                            | Playwright + axe smoke       |
| `npm run test:lighthouse`                     | Lighthouse CI (≥ 90 budgets) |
| `npm run supabase:*`                          | Local Supabase               |
| `npm run inngest:dev`                         | Inngest Dev Server           |

## Phase 0.4 how to test

```bash
npm run typecheck && npm run lint && npm run test && npm run build
npx playwright install chromium
npm run test:e2e
# Optional (needs Chrome):
npm run test:lighthouse
```

## Key paths

| Path                                             | Role                                          |
| ------------------------------------------------ | --------------------------------------------- |
| `.github/workflows/ci.yml`                       | CI (§19.2)                                    |
| `.github/dependabot.yml`                         | Dependency updates                            |
| `vercel.json`                                    | Preview/prod region `iad1` + security headers |
| `docs/deploy.md`                                 | Preview deployment notes                      |
| `src/components/query-provider.tsx`              | TanStack Query                                |
| `src/inngest/` + `src/app/api/inngest`           | Inngest skeleton                              |
| `src/instrumentation*.ts` + `sentry.*.config.ts` | Sentry (env-gated)                            |
| `src/app/api/health`                             | Health probe                                  |
| `lighthouserc.cjs`                               | Lighthouse ≥ 90                               |
