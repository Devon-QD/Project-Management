# PM-TU

Construction project management platform (Trinidad & Tobago).

Base currency **TTD** · Timezone `America/Port_of_Spain` · Spec: [`docs/SPEC.md`](docs/SPEC.md)

## Phase 0.1 — Foundation scaffold

Next.js 15 (App Router) · TypeScript strict · Tailwind CSS v4 · shadcn/ui · ESLint · Prettier

Supabase, Sentry, and Inngest are **not** wired yet (Phases 0.2 / 0.4).

## Local development

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Scripts

| Script                 | Purpose                     |
| ---------------------- | --------------------------- |
| `npm run dev`          | Dev server (Turbopack)      |
| `npm run build`        | Production build            |
| `npm run start`        | Serve production build      |
| `npm run lint`         | ESLint                      |
| `npm run typecheck`    | TypeScript (`tsc --noEmit`) |
| `npm run format`       | Prettier write              |
| `npm run format:check` | Prettier check              |

## Key paths

| Path                        | Role                           |
| --------------------------- | ------------------------------ |
| `docs/SPEC.md`              | Master build specification     |
| `.cursor/rules/project.mdc` | Cursor always-on project rules |
| `src/app/`                  | App Router routes              |
| `src/components/ui/`        | shadcn/ui primitives           |
| `src/lib/constants.ts`      | App name, currency, timezone   |
| `src/modules/`              | Feature modules (from Phase 1) |
