# PM-TU

Construction project management platform (Trinidad & Tobago).

Base currency **TTD** · Timezone `America/Port_of_Spain` · Spec: [`docs/SPEC.md`](docs/SPEC.md)

## Stack so far

| Phase                                                                          | Status      |
| ------------------------------------------------------------------------------ | ----------- |
| **0.1** Foundation (Next.js 15, TS strict, Tailwind, shadcn, ESLint, Prettier) | Done        |
| **0.2** Supabase local CLI, env, clients, IP/UA forwarding                     | Done        |
| **0.3** Design system tokens, AppShell, §6.5 components, branded 404/error     | Done        |
| 0.4 CI, Sentry, TanStack Query, Inngest                                        | Not started |

## Local development

```bash
npm install
cp .env.example .env.local   # or keep existing .env.local
npm run supabase:start       # needs Docker/Podman
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Scripts

| Script                                        | Purpose                |
| --------------------------------------------- | ---------------------- |
| `npm run dev`                                 | Dev server (Turbopack) |
| `npm run build`                               | Production build       |
| `npm run lint` / `typecheck`                  | Quality gates          |
| `npm run supabase:start\|stop\|status\|reset` | Local Supabase         |

## Phase 0.3 how to test

1. `npm run typecheck && npm run lint && npm run build`
2. `npm run dev` → portfolio shell with sidebar, top bar, KPI tiles, status pills, empty state
3. Toggle dark mode (moon/sun in top bar)
4. Open command palette (`Ctrl/Cmd+K` or search field)
5. Visit a missing route (e.g. `/nope`) → branded 404
6. Resize to mobile → hamburger opens sidebar sheet

## Key paths

| Path                                                       | Role                                           |
| ---------------------------------------------------------- | ---------------------------------------------- |
| `src/app/globals.css`                                      | Brand + status + health tokens, dark mode      |
| `src/lib/design-tokens.ts`                                 | Status / health / priority maps                |
| `src/lib/format.ts`                                        | `formatMoney` / `formatDate` (TT$, DD/MM/YYYY) |
| `src/components/layout/app-shell.tsx`                      | AppShell                                       |
| `src/components/*.tsx`                                     | §6.5 design components                         |
| `src/components/ui/*`                                      | shadcn primitives                              |
| `src/app/not-found.tsx` / `error.tsx` / `global-error.tsx` | Branded errors                                 |
| `src/app/(app)/`                                           | Shell routes (auth later)                      |
