# Preview deployments & environments

PM-TU targets **Vercel** (US East `iad1`) + **Supabase** in the same region (SPEC §4 / §19.1).

## Environments

| Env        | Vercel                                        | Supabase                 | Notes                        |
| ---------- | --------------------------------------------- | ------------------------ | ---------------------------- |
| Local      | `npm run dev`                                 | `npm run supabase:start` | `.env.local`                 |
| Preview    | Per-PR deployment                             | Staging project (shared) | Auto from GitHub when linked |
| Staging    | Production branch alternate / staging project | Staging Supabase         | Pre-release UAT              |
| Production | `main` production                             | Production Supabase      | Real data only               |

## Wire preview deploys (when ready to push)

1. Create GitHub repo and push `main`.
2. Import the repo in Vercel → Framework Preset **Next.js** → Region **Washington, D.C. (iad1)**.
3. Set env vars from `.env.example` on **Preview** and **Production** separately (never reuse production Supabase on preview).
4. Enable **Preview Deployments** for pull requests (default).
5. Optional: protect `main` so PRs must be green (CI workflow in `.github/workflows/ci.yml`).

## Secrets checklist

- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY` (server only)
- `SENTRY_DSN` / `NEXT_PUBLIC_SENTRY_DSN` (optional until monitoring is live)
- `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` (Inngest Cloud)
- `NEXT_PUBLIC_APP_URL` (canonical URL per environment)

## Local preview of production build

```bash
npm run build && npm run start
```
