<div align="center">

# 🏗️ PM-TU
### Construction Project Management Platform — Master Build Specification

![Version](https://img.shields.io/badge/spec-v2.0-F26B1D?style=for-the-badge)
![Status](https://img.shields.io/badge/status-ready%20to%20build-16A34A?style=for-the-badge)
![Stack](https://img.shields.io/badge/stack-Next.js%20%7C%20Supabase%20%7C%20Tailwind-2563EB?style=for-the-badge)
![Currency](https://img.shields.io/badge/base%20currency-TTD-FFC21A?style=for-the-badge)

**[COMPANY NAME]** · Prepared for building with **Cursor**

</div>

---

## 📋 Document Info

| Field | Value |
|---|---|
| **Document** | Master Build Specification |
| **Version** | 2.0 |
| **Owner** | _[Name / role]_ |
| **Last updated** | 24/11/2026 |
| **Status** | 🟢 Approved for Phase 0–1 build |
| **Supersedes** | `construction-pm-spec.md` (v1) |

### 🎨 Legend used throughout this document

| Symbol | Meaning |
|---|---|
| 🟥 **MUST** | Required for launch (MVP) |
| 🟦 **SHOULD** | High value, build soon after launch |
| 🟩 **COULD** | Nice to have / future |
| `P0` … `P6` | Build phase (see [§20 Roadmap](#20--build-roadmap)) |
| 🏆 | Feature inspired by an industry-leading product |
| 📝 | Space for your own notes |
| ⚠️ | Important rule — do not skip |

> [!TIP]
> **How to use this document with Cursor**
> 1. Create the project (Phase 0) and save this file as `docs/SPEC.md`.
> 2. Copy [Appendix B](#appendix-b--cursor-rules-file) into `.cursor/rules/project.mdc` so Cursor follows the rules on every request.
> 3. Ask for **one step at a time**: *"Read @docs/SPEC.md. Build Phase 1, Step 1.4 only. List what you built and how to test it."*
> 4. Test → commit → next step. Record decisions in [Appendix F](#appendix-f--decision-log).

> [!NOTE]
> **Diagrams** are written in Mermaid. They render on GitHub, and in Cursor/VS Code with the *Markdown Preview Mermaid Support* extension.

---

## 📑 Table of Contents

| # | Section | # | Section |
|---|---|---|---|
| 1 | [Vision & Goals](#1--vision--goals) | 12 | [Dashboards & KPIs](#12--dashboards--kpis) |
| 2 | [Best of the Industry](#2--best-of-the-industry) | 13 | [Core Modules](#13--core-modules) |
| 3 | [Product Principles](#3--product-principles) | 14 | [Reports](#14--reports) |
| 4 | [Architecture & Tech Stack](#4--architecture--tech-stack) | 15 | [Automations](#15--automations) |
| 5 | [Scalability Framework](#5--scalability-framework) | 16 | [Integrations & API](#16--integrations--api) |
| 6 | [Design System](#6--design-system) | 17 | [Data Model](#17--data-model) |
| 7 | [Speed & Polish Standards](#7--speed--polish-standards) | 18 | [Currency & Locale](#18--currency--locale) |
| 8 | [Authentication & Security](#8--authentication--account-security) | 19 | [Production Readiness](#19--production-readiness) |
| 9 | [Users, Roles & Permissions](#9--users-roles--permissions) | 20 | [Build Roadmap](#20--build-roadmap) |
| 10 | [Audit & Compliance](#10--audit--compliance) | 21 | [Cursor Playbook](#21--cursor-playbook) |
| 11 | [Notifications, Alerts & Email (SMTP)](#11--notifications-alerts--email-smtp) | — | [Appendices A–H](#appendices) |

---

## 1. 🎯 Vision & Goals

**Vision:** One fast, colorful, easy place where every project manager, procurement officer, site team and director can see **exactly where every construction project stands** — schedule, cost, supply and risk — and be **alerted the moment something changes**.

### Goals

| # | Goal | How we'll measure it |
|---|---|---|
| G1 | Replace spreadsheets, emails and WhatsApp threads as the source of truth | 100% of active projects in the app within 3 months of launch |
| G2 | See project status at a glance | Any user can answer "is this project on track?" in < 10 seconds |
| G3 | Procurement linked to schedule | Late deliveries flag affected tasks automatically, 100% of the time |
| G4 | Reports in minutes, not hours | Weekly progress report generated in < 1 minute (vs. hours today) |
| G5 | Full accountability | Every login and change traceable (who, what, when, where) |
| G6 | Fast and delightful | Pages load < 2 s; actions feel instant; users rate it 4+/5 |

### 👥 Users (personas)

| Persona | Main needs | Primary screens |
|---|---|---|
| 🛡️ **Admin** | Control users, roles, security, settings; investigate activity | Admin, Audit, Settings |
| 👷 **Project Manager** | Plan and run projects, approve, report | Project dashboard, Schedule, Budget, Approvals |
| 📦 **Procurement Officer** | Buy materials on time and on budget across all projects | Procurement dashboard, POs, Deliveries, Suppliers |
| 🦺 **Site Staff / Supervisor** | Update tasks, log the day, take photos — on a phone | My Work, Site Mode, Daily Logs, Punch |
| 📈 **Director / Executive** | Portfolio health, money, risk | Portfolio dashboard, Reports |
| 👁️ **Viewer** | Read-only visibility | Dashboards, Reports |
| 🤝 **External (future)** | Subcontractors / clients see only what's shared with them | Portals (`P6`) |

> [!NOTE]
> **📝 Notes — Vision & Goals**
> - _Add target launch date, budget, internal champions, etc._
> -

---

## 2. 🏆 Best of the Industry

We studied the leading tools and take the **best idea from each**:

| Product | What it does best | What we build |
|---|---|---|
| **Microsoft Project / Primavera P6** | Scheduling engine: WBS, dependencies, critical path, baselines, calendars, constraints | Full CPM scheduling, multiple baselines, working calendars with TT public holidays, constraints (§13.2) |
| **monday.com** | Colorful boards, many views of one dataset, simple automations, custom columns | Board / Table / Gantt / Calendar / Workload views, **custom fields**, "When → Then" automation builder (§13.2, §15) |
| **Procore** | Construction workflows: RFIs, submittals, daily logs, punch, change events → change orders, commitments, budget forecasting | Field & control modules (§13.7–§13.11), budget forecasting (§13.5) |
| **Autodesk Construction Cloud / Aconex** | Document control, drawing versions, transmittals, issues pinned on drawings | Document control with revisions, transmittals, drawing markups & pins (§13.6) |
| **Fieldwire** | Mobile-first field use, tasks pinned to plans, offline | Site Mode, photo markup, offline-ready PWA (`P5`) |
| **Smartsheet** | Spreadsheet-familiar grid, cross-project reports | Spreadsheet-style Table view, cross-project report builder (§14) |
| **Asana** | Workload view, My Tasks, rules, goals | Workload view, My Work, approval rules |
| **Linear** | Speed: keyboard-first, command palette, optimistic UI, beautiful inbox | Ctrl+K palette, shortcuts, optimistic updates, Notification Inbox (§7, §11) |
| **Notion / Slack** | Threaded comments, @mentions, reactions | Updates feed with threads, mentions, reactions on every record |
| **Buildertrend** | Client & subcontractor portals | External portals (`P6`) |

> [!NOTE]
> **📝 Notes — Inspiration**
> - _Features seen elsewhere that we should consider:_
> -

---

## 3. 🧭 Product Principles

1. ⚡ **Instant by default** — every action responds immediately; saving happens in the background.
2. 🎨 **Color means something** — the same color always means the same status, everywhere.
3. 📱 **Built for the site, not just the office** — big tap targets, camera-first, works on weak signal.
4. 🔔 **Tell the right people, once** — smart, grouped, relevant alerts; never spam.
5. 🧾 **Everything is accountable** — every change is audited and nothing is truly deleted.
6. 🔗 **One source of truth** — a PO, a task and a cost are linked, never re-typed.
7. 🧩 **Built to grow** — every module follows the same pattern so new ones plug in easily.
8. 🔒 **Secure by design** — the database enforces permissions, not just the screen.

---

## 4. 🧱 Architecture & Tech Stack

### 4.1 Stack

| Layer | Choice | Why |
|---|---|---|
| 🖥️ Framework | **Next.js 15 (App Router)** + **TypeScript (strict)** | Server Components + streaming = fast first load |
| 🎨 UI | **Tailwind CSS** + **shadcn/ui** + **lucide-react** + **Framer Motion** | Modern, accessible, consistent |
| 🗄️ Database | **Supabase Postgres** + **Row Level Security** | Relational, secure, real-time |
| 🔐 Auth | **Supabase Auth** (email + password, TOTP 2FA) | Invite-only, secure sessions |
| ⚡ Real-time | **Supabase Realtime** | Live toasts, live boards, presence |
| 📁 Files | **Supabase Storage** (private buckets, signed URLs) | Documents, photos |
| 🔄 Client data | **TanStack Query** | Caching, optimistic updates, background refresh |
| 🧾 Forms | react-hook-form + **zod** | One schema for client + server validation |
| 📊 Tables / lists | TanStack Table + **TanStack Virtual** | Big grids stay smooth |
| 🗂️ Drag & drop | dnd-kit | Boards, reordering |
| 📅 Gantt | MIT-licensed React Gantt (e.g. SVAR React Gantt) — confirm license | Timeline + dependencies |
| 📈 Charts | **Recharts**; react-leaflet for maps | Dashboards & reports share components |
| 🔔 Toasts | **sonner** | Pop-up alerts |
| ✉️ Email | **Provider-agnostic**: **SMTP (Nodemailer)** or **Resend**; templates in **React Email** | See §11.6 |
| ⏱️ Background jobs | **Inngest** (runs on Vercel: queues, retries, schedules, fan-out) | Emails, reports, digests, KPI snapshots |
| 📄 PDF / Excel | @react-pdf/renderer · exceljs | Branded reports |
| 🛡️ Rate limiting | Upstash Redis | Login, search, exports |
| 🐞 Monitoring | **Sentry**, Vercel Analytics + Speed Insights, uptime monitor | Know before users tell you |
| 🧪 Testing | Vitest · Playwright · pgTAP (database/RLS tests) · axe (accessibility) | Quality gates in CI |
| ☁️ Hosting | **Vercel** + **Supabase**, **same region: US East** (closest to Trinidad) | ⚠️ Low latency |

### 4.2 System overview

```mermaid
flowchart LR
  U[👷 Users<br/>Browser / Phone PWA] -->|HTTPS| V[Next.js on Vercel<br/>Server Components + Server Actions]
  V -->|SQL via RLS| DB[(Supabase Postgres)]
  V --> ST[(Supabase Storage)]
  DB -->|Realtime| U
  DB -->|domain_events outbox| J[Inngest Jobs]
  J --> N[Notification Engine]
  N --> T[In-app toast + Inbox]
  N --> E[Email: SMTP / Resend]
  N --> P[Web Push]
  J --> R[Reports PDF/Excel]
  J --> K[KPI Snapshots]
  J --> W[Webhooks / Integrations]
```

### 4.3 Code organisation (feature modules)

```
src/
  app/                      # routes only (thin)
  modules/
    projects/   schedule/   procurement/   budget/   documents/
    field/      rfis/       submittals/    change-orders/  punch/
    meetings/   directory/  reports/       notifications/  audit/
    admin/      search/     dashboards/    automations/    integrations/
      ├─ components/        # UI for this module
      ├─ server/            # server actions & queries
      ├─ schemas.ts         # zod schemas
      ├─ permissions.ts     # permission keys for this module
      ├─ events.ts          # domain events this module emits
      └─ README.md          # module notes
  lib/                      # supabase clients, audit, currency, email, utils
  components/ui/            # shared design-system components
supabase/migrations/        # all SQL, versioned
emails/                     # React Email templates
docs/SPEC.md                # this file
```

### 4.4 Coding conventions ⚠️
- **All schema changes are SQL migrations** in `supabase/migrations/`. Never edit the live database by hand.
- **Write path:** Server Action → zod validate → permission check → write (in a transaction) → emit domain event → return typed result.
- **Service-role key is server-only.** Never imported into client code.
- **Every table** has: `id uuid`, `org_id uuid`, `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, `version int` (for edit-conflict detection).
- **No hard deletes** of business data — soft delete + Trash/restore.
- **Money** is `numeric(16,2)` + currency code. Never floats.
- **Timestamps** stored in UTC, displayed in `America/Port_of_Spain`.
- **Every list**: server-side search, filter, sort, pagination, export (if permitted).
- **Every screen**: loading skeleton, empty state, error state.

> [!NOTE]
> **📝 Notes — Architecture**
> - _Hosting account owner, domain name, Supabase plan, etc._
> -

---

## 5. 🧩 Scalability Framework

Designed so you can **keep adding modules, users, projects and integrations without rework**.

| Building block | What it means | Why it matters later |
|---|---|---|
| 🏢 **Organisation-ready** | Every table has `org_id`; RLS filters by it | Add divisions, sister companies or a client portal without re-designing the database |
| 📦 **Module pattern** | Every module follows the same template ([Appendix A](#appendix-a--new-module-template)) | New features are predictable for Cursor to build |
| 📣 **Domain events (outbox)** | Every important change writes a row to `domain_events` | Notifications, automations, webhooks, KPIs and search all subscribe — add new consumers without touching modules |
| 🏷️ **Custom fields** 🏆 | Admins add their own fields (text, number, money, date, dropdown, person, checkbox) to projects, tasks, POs, etc. | Adapt the app without code changes |
| 🔑 **Permission keys** | `module.action` strings, registered by each module | New modules appear in the roles grid automatically |
| 🔔 **Event catalogue** | Each event registers its notification defaults | New modules get alerts "for free" |
| 🚩 **Feature flags** | Turn features on per org / role / user / project | Safe rollouts, pilots |
| 🔌 **Public API + webhooks** | Versioned `/api/v1`, scoped API keys, signed webhooks | Accounting, BI tools, future mobile app |
| 🌍 **i18n-ready** | All UI text in message files (English now) | Spanish/other languages later if needed |
| 📈 **Data growth** | Audit & event tables partitioned by month; archived after retention | Stays fast at millions of rows |

### Domain event flow

```mermaid
flowchart TD
  A[User action<br/>e.g. PO delivery date changed] --> B[Server Action<br/>validate + permission + write]
  B --> C[(Row change)]
  C --> D[audit_log<br/>via trigger]
  B --> E[(domain_events<br/>po.delivery_date_changed)]
  E --> F[Notification Engine]
  E --> G[Automations]
  E --> H[KPI / Health recalc]
  E --> I[Search index]
  E --> J[Webhooks]
```

> [!NOTE]
> **📝 Notes — Scalability**
> - _Future modules or integrations we already know we want:_
> -

---

## 6. 🎨 Design System

**Look & feel:** bold, clear, modern and industrial — high-visibility site colors on a clean blueprint-white canvas. Generous white space, strong status color, large readable type.

### 6.1 Brand colors

| Swatch | Token | Name | Hex | Use |
|---|---|---|---|---|
| 🟧 | `primary` | **Hi-Vis Orange** | `#F26B1D` | Primary buttons, active nav, key highlights |
| ⬛ | `secondary` | **Steel Navy** | `#1B2635` | Sidebar, top bar, dark surfaces |
| 🟨 | `accent` | **Caution Yellow** | `#FFC21A` | Milestones, badges, highlights |
| 🟦 | `info` | **Blueprint Blue** | `#2563EB` | Links, info, "In progress" |
| ⬜ | `canvas` | **Concrete** | `#F3F4F6` | Page background (light) |
| 🩶 | `muted` | **Slate** | `#64748B` | Secondary text, borders |

### 6.2 Status colors — used identically everywhere ⚠️

| Swatch | Status | Hex | | Swatch | Status | Hex |
|---|---|---|---|---|---|---|
| ⚪ | Not Started | `#94A3B8` | | 🟠 | At Risk | `#F26B1D` |
| 🔵 | In Progress | `#2563EB` | | 🔴 | Delayed / Blocked | `#DC2626` |
| 🟣 | Under Review | `#7C3AED` | | 🟢 | Complete | `#16A34A` |
| 🟡 | On Hold | `#F59E0B` | | ⚫ | Cancelled | `#475569` |

### 6.3 Health (RAG)

| | Health | Rule (defaults, editable in Settings) |
|---|---|---|
| 🟢 | **On Track** | Schedule variance ≤ 0 days AND cost variance ≤ 0% |
| 🟠 | **At Risk** | 1–10 days behind OR 0–5% over budget OR SPI/CPI 0.90–0.99 |
| 🔴 | **Delayed** | > 10 days behind OR > 5% over budget OR SPI/CPI < 0.90 |

### 6.4 Typography & spacing
- **Headings:** Barlow / Barlow Semi Condensed (600–700). **Body/UI:** Inter (400–600). **Numbers:** tabular figures.
- Type scale: 12 · 14 · 16 · 20 · 24 · 32 · 40.
- Spacing scale: 4-px grid (4, 8, 12, 16, 24, 32, 48).
- Corners: `rounded-xl` cards, `rounded-lg` controls, pill-shaped status labels.

### 6.5 Components (build once, reuse everywhere)
`AppShell` · `Sidebar` · `TopBar` · `CommandPalette` · `PageHeader` · `KpiTile` · `StatusPill` · `HealthBadge` · `PriorityFlag` · `MoneyText` · `DateText` · `AvatarStack` · `PresenceAvatars` · `DataTable` · `BoardColumn` · `TaskCard` · `Drawer` · `EmptyState` · `ErrorState` · `Skeleton` · `ConfirmDialog` · `UndoToast` · `FileDropzone` · `PhotoGrid` · `ActivityFeed` · `CommentThread` · `ApprovalStepper` · `Timeline` · `ChartCard` · `FilterBar` · `SavedViewPicker` · `CustomFieldRenderer`

### 6.6 Motion
- 150–200 ms ease-out for drawers, menus, toasts, hover states. Drag and drop with spring physics.
- Respect `prefers-reduced-motion` (turn off non-essential animation).
- Never animate layout during data loading (no jumping content).

### 6.7 Dark mode & accessibility
- Light mode default; full dark mode (`dark:` classes); user choice saved to profile.
- **WCAG 2.2 AA**: contrast, keyboard navigation, visible focus rings, screen-reader labels, color never the only signal (pills always have text + icon).
- Automated **axe** checks in CI; manual keyboard test per release.

### 6.8 Writing style
- Sentence case. Short, plain words. Verb-first buttons ("Create project", "Approve PO").
- Errors say what happened + what to do: "Couldn't save — you're offline. We'll retry when you're back."
- Dates `29 Dec 2026`; money `TT$1,250,000.00`, a loss `-TT$591,971.63`. Files for other programs keep `2026-12-29`.

> [!NOTE]
> **📝 Notes — Design**
> - _Logo files, final brand colors, font license notes:_
> -

---

## 7. ⚡ Speed & Polish Standards

### 7.1 Performance budgets (enforced in CI) ⚠️

| Metric | Target |
|---|---|
| Largest Contentful Paint (page load) | **< 2.0 s** on 4G |
| Interaction to Next Paint (click response) | **< 200 ms** |
| Dashboard data | **< 1 s** for 50 active projects |
| Global search | **< 300 ms** |
| JavaScript per route | **< 200 KB** gzipped |
| Lighthouse (Performance, Accessibility, Best Practices) | **≥ 90** |

### 7.2 How we make it snappy
- 🌎 **Same region** for Vercel and Supabase (US East).
- 🧠 **Server Components + streaming** with `loading.tsx` skeletons on every route.
- ⚡ **Optimistic updates** via TanStack Query for status changes, drag/drop, edits, comments — rollback with an error toast on failure.
- 🔄 **Realtime patches the cache** (update one row) instead of refetching whole pages.
- 🖱️ **Prefetch on hover** for links to projects, tasks, POs.
- 📦 **Lazy-load heavy features** (Gantt, charts, PDF, Excel, maps) with dynamic imports.
- 📜 **Virtualised lists** for tables > 100 rows and the Gantt.
- 🖼️ **Images:** compress on the phone before upload (max 2000 px, ~80% quality), generate thumbnails, `next/image`.
- 🗃️ **Database:** indexes on all foreign keys and filters; dashboard queries via SQL views / RPC (no N+1); connection pooling; materialised views where needed.
- ⏱️ **Background jobs** for anything slow (emails, PDFs, fan-out) — users never wait.

### 7.3 Polish checklist 🏆
- ↩️ **Undo instead of "Are you sure?"** for reversible actions ("Task deleted · Undo").
- ⌨️ **Keyboard-first:** `Ctrl/Cmd+K` palette, `/` search, `N` new, `G P` go to projects, `G M` my work, `?` shortcut list.
- ✏️ **Inline editing** with autosave + "Saved ✓" indicator.
- 👀 **Presence:** see who else is viewing a record ("Anisa is viewing").
- 🛑 **Edit conflicts:** `version` column; if someone else saved first → "Kevin changed this 1 min ago — Review changes".
- 💾 **Unsaved-changes guard** on forms; drafts autosaved locally.
- 🔖 **Saved views** 🏆: users save filters/grouping/columns per view and can share them with the team.
- 🧭 **Breadcrumbs + recently viewed** for fast navigation.
- 🎉 **First-run setup checklist** for Admin; short product tour for new users; **"What's new"** panel.
- 🖨️ **Print styles** for dashboards and records.
- 📱 **Installable PWA** with web push notifications.
- 🚫 **Branded** 404 / 500 / offline / maintenance pages; error boundaries per panel.

> [!NOTE]
> **📝 Notes — Speed & Polish**
> -

---

## 8. 🔐 Authentication & Account Security

### 8.1 Login (email + password) 🟥 `P1`
- **Invite-only** — no public sign-up.
- Branded login page: logo, email, password, "Forgot password?".
- Login runs through a **Server Action** so every attempt is recorded (§10.1).
- **Password policy:** ≥ 12 characters, letter + number; leaked-password check where available.
- **Lockout:** 5 failed attempts in 15 min → locked 15 min (configurable). Admins alerted.
- **2FA (TOTP app):** optional for all, **mandatory per role** (Admin by default).
- **Idle timeout:** 30 min (configurable), with a 60-second warning.
- **"Remember this device"** for 30 days (still requires password; skips 2FA prompt only if policy allows).
- **Optional IP allow-list** per role (off by default).
- Deactivated users cannot log in (attempt is logged).

### 8.2 Invite & password emails
- Invite, password-reset and 2FA-reset emails are generated server-side with `supabase.auth.admin.generateLink()` and **sent through our own email system (§11.6)** — so they use **your SMTP**, your branding and are tracked in the delivery log.
- Invite link expiry: 7 days (configurable); Admin can resend or revoke.

### 8.3 Sessions & devices
- Users see their **active sessions & devices** and can sign out others.
- Admin can **force sign-out** any user.
- New device / new country login → email to the user ("Was this you?") + Admin alert if suspicious.

> [!NOTE]
> **📝 Notes — Authentication**
> -

---

## 9. 👥 Users, Roles & Permissions

### 9.1 Roles 🟥 `P1`
System roles (cannot be deleted; permissions editable except Admin = full):
🛡️ **Admin** · 👷 **Project Manager** · 📦 **Procurement Officer** · 🦺 **Site Staff** · 👁️ **Viewer**

Admins can create **custom roles** (e.g. Director, Quantity Surveyor, Site Supervisor, Safety Officer) by duplicating and editing.

### 9.2 Permission model
- **Permission key** = `module.action`, e.g. `procurement.approve`.
- **Actions:** `view` · `create` · `edit` · `delete` · `approve` · `export` · `manage` (module settings).
- **Scopes:** `own` (records I created/am assigned) · `project` (projects I'm a member of) · `all`.
- **Two levels:**
  1. **Global role** — across the app.
  2. **Project role** — per project (PM on Project A, Viewer on Project B).
- **Field-level protection** 🏆: sensitive fields (contract value, rates, supplier pricing) can be hidden per role.
- **Money limits:** approval permissions can carry a **maximum amount** (e.g. PM approves POs up to TT$50,000).

### 9.3 Default matrix (seed)

| Module | 🛡️ Admin | 👷 PM | 📦 Procurement | 🦺 Site Staff | 👁️ Viewer |
|---|---|---|---|---|---|
| Projects | ✅ all | view, create, edit, export | view (all) | view | view, export |
| Schedule & tasks | ✅ all | ✅ all | view | view, create, edit (own) | view |
| Procurement | ✅ all | view, create, approve ≤ limit | ✅ all | view | view |
| Suppliers / Directory | ✅ all | view | ✅ all | view | view |
| Budget & cost | ✅ all | view, edit, export | view, edit, export | — | view |
| Documents | ✅ all | ✅ all | view, create | view, create | view |
| Field (logs, photos, inspections) | ✅ all | ✅ all | view | view, create, edit (own) | view |
| RFIs / Submittals | ✅ all | ✅ all | view | view, create | view |
| Change orders | ✅ all | view, create, edit, approve ≤ limit | view | view | view |
| Punch list | ✅ all | ✅ all | view | view, create, edit | view |
| Meetings | ✅ all | ✅ all | view | view | view |
| Reports | ✅ all | view, export | view, export | — | view, export |
| Users, Roles, Audit, Settings | ✅ all | — | — | — | — |

### 9.4 Enforcement ⚠️
- **Database is the source of truth:** RLS on every table using `has_permission(key, project_id)`.
- UI hides/disables actions via `<Can permission="tasks.edit">`, but **never relies on it**.
- Every Server Action checks permission; denials are audit-logged.
- **pgTAP tests** prove each role can/can't read and write what the matrix says.

### 9.5 Admin → Users screen
- Table: avatar, name, email, role, status (🟡 Invited · 🟢 Active · 🔴 Locked · ⚫ Deactivated), 2FA, last login (time + location), projects.
- Actions: invite, edit, change role, manage projects, reset password, resend invite, unlock, force sign-out, deactivate/reactivate.
- **Bulk actions:** invite from CSV, change role, add to project.
- User page tabs: Profile · Projects & roles · Login history · Activity · Sessions & devices · Notification settings.
- Users are **never deleted** (history preserved).

### 9.6 Admin → Roles & Permissions
- Permission grid (modules × actions) with scope selector and approval limits.
- Duplicate role, compare two roles side by side, "View as this role" preview 🏆.
- All changes audited with before/after.

### 9.7 External users 🟩 `P6`
Subcontractor and client accounts with a **portal**: see only shared items (their tasks, RFIs, submittals, punch items, documents). Separate role type, stricter defaults.

> [!NOTE]
> **📝 Notes — Roles & Permissions**
> - _Custom roles we need on day one:_
> -

---

## 10. 🧾 Audit & Compliance

Answers **who** did **what**, **when**, **from where**, and **exactly what changed**. 🟥 `P1`

### 10.1 Login & session activity (`auth_events`)
**Events:** login success/failed/blocked (locked, deactivated, IP), logout, session timeout, session revoked, password reset requested/changed, 2FA enabled/disabled/failed, account locked/unlocked, invite sent/accepted.

**Captured:** time (UTC), user, email attempted, IP, city/region/country (Vercel geo headers), browser, OS, device type, new-device flag, new-country flag, suspicious flag + reason, failure reason. **Never** the attempted password.

**🚨 Suspicious activity → Admin alert (toast + email):**
- 3+ failed logins on one account in 15 min · account locked
- Login from a new country or new device
- 10+ failed logins from one IP across accounts in 15 min
- Login outside working hours (optional)

### 10.2 Change history (`audit_log`)
Every create · update · delete · restore · approve · reject · status change · assignment · permission/role change · export · download.

**Captured:** time, actor (name, email, role — copied at the time), action, entity type/id/label, project, **before & after JSON**, changed fields, IP, user agent, request id, hash chain.

**How:** generic Postgres trigger on every business table + `logAudit()` helper for non-row events. Client IP/user agent forwarded as request headers.

### 10.3 Tamper protection ⚠️
- **Append-only:** no update/delete policies; a trigger raises an error on UPDATE/DELETE/TRUNCATE — even for the service role.
- **Hash chain:** each row stores `prev_hash` + `hash`; **"Verify integrity"** button proves no record was altered or removed.
- **Partitioned by month**; retention **7 years** (configurable); older partitions archived to Storage, never silently deleted.

### 10.4 Audit screens (Admin → Audit)
1. 📜 **Activity log** — filter by date, user, role, project, module, action, IP; side panel with **before/after diff** (🟥 old / 🟩 new).
2. 🔑 **Login activity** — success/failure, locations, devices; suspicious rows in red; country breakdown.
3. 🟢 **Active sessions** — who's online now; end session.
4. 📊 **Audit dashboard** — logins/day, failures, changes per user/project, top-changed records.
5. ✅ **Integrity check** and 📤 **export** (export itself is logged).

### 10.5 History tab on every record
> **Kevin Ramdial** changed **Delivery date** from **12 Dec 2026** → **20 Dec 2026** on **PO-1042** · 24 Nov 2026, 3:14 pm · Port of Spain, TT

### 10.6 Privacy & compliance
- Privacy notice for staff; data minimisation (no passwords, no unnecessary personal data).
- Data export for a user on request; retention rules documented.
- ⚠️ Confirm obligations under Trinidad & Tobago's **Data Protection Act** with your legal adviser.

> [!NOTE]
> **📝 Notes — Audit & Compliance**
> - _Retention period agreed with management/legal:_
> -

---

## 11. 🔔 Notifications, Alerts & Email (SMTP)

Fully integrated: **every module emits events → one engine decides who is told, how and when.** 🟥 `P1`

### 11.1 Pipeline

```mermaid
flowchart LR
  EV[(domain_events)] --> RE[Rules engine<br/>who · which channel · priority]
  RE --> DD[Dedupe + batch<br/>2-min window]
  DD --> PREF[User preferences<br/>quiet hours · mutes · follows]
  PREF --> IN[🔔 Inbox + toast<br/>Realtime]
  PREF --> EM[✉️ Email queue<br/>instant or digest]
  PREF --> PU[📱 Web push]
  PREF --> FUT[💬 Future: WhatsApp / SMS / Teams / Slack]
  EM --> PRV{Email provider}
  PRV --> SMTP[SMTP server]
  PRV --> RS[Resend API]
  EM --> LOG[(email_messages<br/>delivery log)]
```

### 11.2 Channels

| Channel | Description | Phase |
|---|---|---|
| 🍞 **Pop-up toast** | Real-time, bottom-right; avatar + message + **View** button; high-priority stays until dismissed | `P1` |
| 📥 **Notification Inbox** 🏆 | Linear-style inbox: All · Unread · Mentions · Approvals; **mark done, snooze, mark all read**; keyboard navigation | `P1` |
| 🏷️ **Badges** | Unread count on bell, browser tab title `(3) PM-TU`, sidebar counters (Approvals 4) | `P1` |
| ✉️ **Email — instant** | High-priority & opted-in events | `P1` |
| 🗞️ **Email — digest** | Daily (07:00) or weekly summary of everything else | `P2` |
| 📱 **Web push** | Phone/desktop push via PWA for high-priority alerts | `P5` |
| 📌 **In-record alerts** | Inline banners on records, e.g. "⚠️ Delivery PO-1042 is late — blocks this task" | `P2` |
| 📢 **System announcements** | Admin banner to all users (maintenance, policy) | `P2` |
| 💬 **WhatsApp / SMS / Teams / Slack** | Via integrations | 🟩 `P6` |

### 11.3 Smart rules ⚠️
- **Never notify the person who made the change.**
- **@mentions always notify** (in-app + email if enabled).
- **Follow / watch** any record 🏆; **mute** a project or thread.
- **Batching:** multiple changes to the same record within 2 minutes → one notification ("Kevin made 4 changes to *Pour level 2 slab*").
- **Digest:** low-priority items roll up into the daily/weekly email.
- **Quiet hours:** per user (e.g. 19:00–06:00, weekends) — non-urgent emails/push wait; in-app still collects.
- **Mandatory alerts:** approvals assigned to you and security alerts cannot be turned off.
- **Escalation** 🏆: unanswered high-priority items escalate (e.g. PO approval pending 48 h → reminder; 72 h → escalate to approver's manager / Admin). Timers configurable.
- **Reminders:** due-soon (24 h before), overdue (daily until resolved, max 5), approval pending.

### 11.4 Event catalogue (defaults — users can adjust non-mandatory ones)

| Event key | Who is notified | In-app | Email | Priority |
|---|---|---|---|---|
| `task.assigned` | Assignee | ✅ | ✅ | 🔵 Normal |
| `task.updated` (status, dates) | Assignee, followers, PM | ✅ | digest | 🔵 Normal |
| `task.due_soon` / `task.overdue` | Assignee, PM | ✅ | ✅ | 🔴 High |
| `task.at_risk` (linked delivery late) | Assignee, PM, Procurement | ✅ | ✅ | 🔴 High |
| `comment.mention` | Mentioned user | ✅ | ✅ | 🔵 Normal |
| `comment.created` on followed item | Followers | ✅ | digest | ⚪ Low |
| `project.member_added` | New member | ✅ | ✅ | 🔵 Normal |
| `project.health_changed` (→ amber/red) | PM, Directors | ✅ | ✅ | 🔴 High |
| `milestone.reached` / `milestone.missed` | Project members, Directors | ✅ | ✅ | 🔵 / 🔴 |
| `po.submitted_for_approval` | Next approver | ✅ | ✅ | 🔴 High · mandatory |
| `po.approved` / `po.rejected` | Requester, Procurement | ✅ | ✅ | 🔵 Normal |
| `delivery.received` | PM, task assignees | ✅ | digest | ⚪ Low |
| `delivery.late` / `delivery.rescheduled` | PM, Procurement, linked task assignees | ✅ | ✅ | 🔴 High |
| `budget.threshold_reached` (80%, 100%) | PM, Directors | ✅ | ✅ | 🔴 High |
| `document.revision_uploaded` | Project members (by discipline) | ✅ | digest | 🔵 Normal |
| `rfi.assigned` / `rfi.answered` / `rfi.overdue` | Assignee / Creator / PM | ✅ | ✅ | 🔵 / 🔴 |
| `submittal.review_requested` / `submittal.returned` | Reviewer / Submitter | ✅ | ✅ | 🔵 Normal |
| `change_order.submitted` / `decided` | Approvers / Creator, PM | ✅ | ✅ | 🔴 High |
| `punch.assigned` / `punch.ready_for_inspection` | Assignee / PM | ✅ | ✅ | 🔵 Normal |
| `daily_log.missing` (by 18:00) | Site supervisor, PM | ✅ | ✅ | 🔵 Normal |
| `meeting.action_assigned` | Assignee | ✅ | ✅ | 🔵 Normal |
| `report.ready` (scheduled) | Recipients | ✅ | ✅ (PDF attached/link) | 🔵 Normal |
| `security.suspicious_login` / `account_locked` | Admins (+ user) | ✅ | ✅ | 🔴 High · mandatory |
| `security.role_changed` / `permissions_changed` | Admins, affected user | ✅ | ✅ | 🔴 High · mandatory |
| `email.delivery_failed` (repeated) | Admins | ✅ | — | 🔴 High |

> New modules **add their events to this catalogue** (see [Appendix A](#appendix-a--new-module-template)).

### 11.5 User preferences (Profile → Notifications)
- Grid: **event groups × channels** (In-app · Email instant · Email digest · Push).
- Digest frequency: off / daily / weekly; digest time.
- Quiet hours & days; per-project mute; "Only notify me about things assigned to me or mentioning me" quick mode.
- Admins set **organisation defaults** and **mandatory** events.

### 11.6 ✉️ Email delivery — SMTP or API (provider-agnostic) ⚠️

**Admin → Settings → Email** lets you choose the provider without code changes:

| Setting | Options / notes |
|---|---|
| **Provider** | 🔘 **SMTP** (your mail server: Microsoft 365, Google Workspace, cPanel host, Amazon SES SMTP, etc.) · 🔘 **Resend** (API) |
| **SMTP host / port** | e.g. `smtp.office365.com` : `587` · presets for Microsoft 365, Google Workspace, Amazon SES, Custom |
| **Security** | STARTTLS (587) · SSL/TLS (465) · None (blocked in production) |
| **Authentication** | Username + password/app password · **OAuth2 (XOAUTH2)** for Microsoft 365 / Google |
| **From name / address** | e.g. `PM-TU <notifications@company.tt>` |
| **Reply-to** | e.g. `projects@company.tt` |
| **Rate limit** | Messages per minute (e.g. 30/min for Microsoft 365) — the queue respects it |
| **Fallback provider** | Optional: if SMTP fails 3× → send via Resend |
| **Test** | **"Send test email"** button with full result/error shown |

**Rules:**
- 🔐 SMTP passwords/secrets are stored **encrypted** (Supabase Vault) and **never sent back to the browser** (shown as `••••••`, "Replace" only).
- 📬 Emails are sent by **background jobs on the Node.js runtime** (Nodemailer) — never during the user's click; retries with backoff (1 min, 5 min, 30 min).
- 📒 **Delivery log** (`email_messages`): queued · sent · failed · bounced, attempts, provider message id, error. Admin screen to search and **resend**.
- 🎨 **Templates** in React Email: branded header (logo, Hi-Vis Orange bar), clear action button, plain-text version, footer with "Manage notification settings" link. Templates for: invite, password reset, 2FA reset, new-device login, notification (instant), digest, approval request (with **Approve / View** buttons that open the app), report delivery.
- 📨 **Deliverability:** set up **SPF, DKIM and DMARC** for your sending domain (checklist in §19.6).
- ⚠️ **Microsoft 365:** SMTP AUTH must be enabled for the sending mailbox, and Microsoft is retiring basic-auth SMTP — prefer **OAuth2** or an app password/relay. Verify Microsoft's current guidance at setup.
- Unsubscribe: notification emails include a link to preferences (mandatory alerts excepted).

> [!NOTE]
> **📝 Notes — Notifications & Email**
> - _Our SMTP provider and sending address:_
> - _Events management wants as mandatory:_
> -

---

## 12. 📊 Dashboards & KPIs

Goal: answer *"Is it on track, on budget, and what needs attention?"* in **under 10 seconds**. 🟥 `P1` (schedule) / `P2` (cost)

### 12.1 Rules
- **KPI tiles on top → charts in the middle → "needs attention" lists at the bottom.**
- Tile = big number + label + comparison (vs plan / last week) + ▲▼ trend + 🟢🟠🔴 colored edge.
- **Everything clickable → drill down** to the filtered list.
- **Permission-aware** (hidden, not empty). **Live** (Realtime) with "Updated hh:mm".
- **Filter bar:** date range, PM, client, type, status, **currency TT$ / US$**.
- **Customise** per user (show/hide/reorder, saved) + **shared dashboard layouts** set by Admin.
- **Presentation mode** for meetings / office TV (auto-rotate projects).
- **Export:** dashboard PDF, chart PNG, chart data Excel (audited).
- Same chart components reused in PDF reports.

### 12.2 🏗️ Project dashboard (project Overview tab)
- **Header:** name, code, client, PM, status, 🟢🟠🔴 health, dates, days remaining, contract value.
- **Schedule tiles:** % complete vs planned · schedule variance (days) · forecast finish · next milestone (countdown) · tasks done/total + overdue.
- **Cost & supply tiles** `P2`: budget used · committed · cost variance · SPI · CPI · late deliveries · change orders (`P4`) · open RFIs/punch (`P4`).
- **Charts:** 📈 **S-curve** planned vs actual · 📊 progress by phase (bar + planned tick) · 🍩 task status · 🗓️ milestone strip · 💰 budget by cost code `P2` · 🔥 cost burn `P2` · 🚚 upcoming deliveries `P2` · 👷 workforce on site `P3`.
- **Needs attention:** overdue & critical tasks, approvals, late deliveries, mentions, recent activity, latest photos `P3`.

### 12.3 🌐 Portfolio dashboard (company-wide)
- **Tiles:** 🟢 On track · 🟠 At risk · 🔴 Delayed (counts) · active projects · portfolio % complete vs plan · contract value (TT$ + US$) · budget spent · overdue tasks · approvals pending · late deliveries · milestones next 30 days.
- **Charts:** planned vs actual by project (worst first) · schedule variance (diverging) · budget vs committed vs actual · monthly spend · team workload · milestones next 60 days · 🗺️ project map (optional).
- **Projects table:** PM, progress vs plan, schedule/cost variance, SPI·CPI, health, next milestone — sortable, exportable.

### 12.4 📦 Procurement dashboard `P2`
Open POs (count, TT$) · awaiting approval · deliveries this week · late deliveries · on-time % (90 days) · spend this month · charts: POs by status, spend by supplier, spend by currency, on-time trend · lists: late deliveries + affected tasks, oldest pending approvals.

### 12.5 🙋 My Work
Tiles: my open tasks · overdue · due this week · awaiting my approval · my projects' health. Lists grouped by project with inline status change; **3-week look-ahead** of my tasks 🏆.

### 12.6 KPI engine
- SQL views: `v_project_kpis`, `v_portfolio_kpis`, `v_procurement_kpis` (formulas in [Appendix D](#appendix-d--kpi-formulas)).
- Nightly **`project_kpi_snapshots`** for S-curves, trends and history.
- Recalculated on relevant domain events (debounced).

> [!NOTE]
> **📝 Notes — Dashboards**
> - _KPIs directors care most about:_
> -

---

## 13. 🧰 Core Modules

Each module follows the same structure: **Purpose · Features · Key data · Permissions · Events · Phase**. Add new modules with [Appendix A](#appendix-a--new-module-template).

### 13.1 🏢 Projects & Portfolio `P1`
**Purpose:** create and organise projects; the home of everything else.
- Project setup wizard: details → client → team → template → baseline currency → done.
- **Project templates** 🏆 ("Commercial building", "Residential house", "Fit-out") with phases, tasks, durations, dependencies, cost codes, checklists.
- Cards / Table / Map views; filters; **saved views**; favourites ⭐.
- Project workspace tabs: Overview · Schedule · Board · Table · Calendar · Procurement · Budget · Documents · Field · RFIs · Submittals · Change Orders · Punch · Meetings · Team · Files · History.
- Team management with project roles; project settings (working calendar, health thresholds, custom fields).
- Archive / close-out with close-out checklist.
- **Permissions:** `projects.*` · **Events:** `project.created`, `project.member_added`, `project.status_changed`, `project.health_changed`, `project.closed`.

### 13.2 📅 Schedule & Tasks `P1` 🏆 (MS Project / P6 + monday.com)
- **WBS** (phases → tasks → sub-tasks), WBS codes, milestones 🟨◆.
- **Views:** Table (spreadsheet-style, inline edit, custom columns) · Board (kanban by status/phase/assignee) · **Gantt** · Calendar · **Workload** (people × weeks, over-allocation in red) · **3-week look-ahead** 🏆 (field-planning view).
- **Dependencies:** FS / SS / FF / SF + lag/lead.
- **Critical path** (CPM forward/backward pass, total float) highlighted 🔴.
- **Constraints:** Start no earlier than, Finish no later than, Must start on.
- **Working calendars:** company calendar with **Trinidad & Tobago public holidays** (seeded, editable) + company non-working days (e.g. Carnival); project-specific calendars; 5- or 6-day weeks.
- **Baselines:** multiple named baselines ("Contract", "Re-baseline after CO-003"); baseline vs actual bars.
- **Drag to reschedule** with auto-shift of successors (preview before confirm).
- **Recurring tasks** (e.g. weekly safety walk).
- **Checklists** inside tasks; attachments; photos; **Updates feed** (threads, @mentions, reactions).
- **Custom fields** on tasks.
- **Import** from Excel and MS Project XML `P5`; export to Excel / PDF.
- **Permissions:** `tasks.*`, `schedule.*` · **Events:** `task.assigned`, `task.updated`, `task.completed`, `task.due_soon`, `task.overdue`, `task.at_risk`, `milestone.reached`, `milestone.missed`, `baseline.created`.

### 13.3 📇 Directory (Companies & Contacts) `P1`/`P2`
- **Companies:** clients, subcontractors, suppliers, consultants (architect, engineer), authorities.
- **Contacts** linked to companies; project directory per project.
- Subcontractor compliance 🟦 `P5`: insurance, licences, certificates with **expiry alerts**.
- Supplier scorecard: on-time %, spend, rating.
- **Permissions:** `directory.*` · **Events:** `company.created`, `compliance.expiring`.

### 13.4 📦 Procurement `P2` 🏆 (Procore commitments)
- **Purchase requests** (from site/PM) → approval → **convert to PO**.
- **Purchase orders:** supplier, project, **linked tasks**, line items with cost codes, tax, currency + **locked exchange rate**, terms, expected delivery, attachments (quotes).
- **Quote comparison** 🟦: up to 3 supplier quotes side-by-side → choose → PO.
- **Approval workflow** by amount thresholds (TT$) and role, multi-step.

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> PendingApproval: Submit
  PendingApproval --> Approved: All steps approve
  PendingApproval --> Rejected: Any step rejects
  Rejected --> Draft: Revise
  Approved --> Sent: Send to supplier
  Sent --> PartiallyDelivered: Partial delivery
  Sent --> Delivered: Full delivery
  PartiallyDelivered --> Delivered
  Delivered --> Closed: Invoice matched
  Draft --> Cancelled
  Approved --> Cancelled
```

- **Deliveries:** received qty, delivery note, photos, condition (on time / late / partial / damaged).
- **Delivery-to-task risk:** expected delivery after linked task start → task 🟠 At Risk + alerts.
- **PO PDF** with company branding; email PO to supplier (via SMTP) 🟦.
- **Permissions:** `procurement.*` (approve with amount limit) · **Events:** `pr.submitted`, `po.submitted_for_approval`, `po.approved`, `po.rejected`, `po.sent`, `delivery.received`, `delivery.late`, `delivery.rescheduled`.

### 13.5 💰 Budget & Cost `P2` 🏆 (Procore budget + Earned Value)
- **Cost codes** (standard list, editable) used across all projects.
- **Budget** by cost code (original → approved changes → revised budget).
- **Committed** (approved POs/subcontracts) · **Actual** (cost entries/invoices) · **Forecast at completion** (editable forecast per line) · **Variance**.
- **Budget alerts** at 80% / 100% of a line or project.
- **Earned value:** PV, EV, AC, SPI, CPI, EAC.
- **Change events** → potential cost before it becomes a change order 🟦.
- **Progress claims / payment applications** & retention 🟩 `P5`.
- **Permissions:** `budget.*` · **Events:** `budget.revised`, `budget.threshold_reached`, `cost.recorded`.

### 13.6 📁 Documents & Drawings `P3` 🏆 (ACC / Aconex)
- Folder structure per project (template), categories, disciplines.
- **Revisions** (A, B, C / 01, 02) with "current" vs "superseded" ⚠️ watermark on old versions.
- **Drawing viewer** with **markups** (pen, shapes, text, measure) and **pins** linking to tasks, RFIs, punch items 🟦.
- **Transmittals:** formally issue documents to parties with acknowledgement tracking 🟦.
- Document review/approval workflow.
- Secure signed downloads (audited); bulk upload; preview PDFs & images in browser.
- **Permissions:** `documents.*` · **Events:** `document.uploaded`, `document.revision_uploaded`, `document.approved`, `transmittal.sent`.

### 13.7 🦺 Field: Daily Logs, Photos, Inspections & Safety `P3`
- **Daily log:** weather (auto-filled from forecast API 🟦), manpower by trade/company, equipment on site, work completed, delays, visitors, deliveries (auto-pulled), notes, photos. **Copy from yesterday** 🏆.
- **Photos:** camera upload, auto date/GPS, tag to task/location, **markup**, timeline gallery.
- **Inspections & QA/QC checklists** 🟦 `P4`: templates (pour checklist, handover), pass/fail/N/A, photos, sign-off, failed items → punch/issue.
- **Safety** 🟩 `P5`: incidents, near misses, toolbox talks, observations.
- **Site Mode** (mobile): large buttons, bottom nav, offline drafts.
- **Events:** `daily_log.submitted`, `daily_log.missing`, `inspection.failed`, `safety.incident_reported`.

### 13.8 ❓ RFIs & 📑 Submittals `P4` 🏆 (Procore)
- **RFIs:** number, subject, question, drawings/spec refs, assignee (consultant), due date, ball-in-court, answer, cost/schedule impact flags → can create change event.
- **Submittals:** register by spec section, required-by dates linked to schedule, review workflow (submitted → under review → approved / approved as noted / revise & resubmit), revisions.
- **Events:** `rfi.created`, `rfi.assigned`, `rfi.answered`, `rfi.overdue`, `submittal.review_requested`, `submittal.returned`.

### 13.9 🔁 Change Orders `P4`
- Change event → change order request → approval → executed; amount (multi-currency), schedule impact days, linked RFIs.
- Approved COs update **revised budget/contract value** and optionally the schedule.
- **Events:** `change_order.submitted`, `change_order.approved`, `change_order.rejected`.

### 13.10 ✅ Punch List `P4`
- Items by location/area, pinned on drawings, photos before/after, assignee (sub), due date; status: open → in progress → ready for inspection → closed.
- **Events:** `punch.assigned`, `punch.ready_for_inspection`, `punch.closed`.

### 13.11 🗣️ Meetings `P4` 🏆
- Meeting series (weekly site meeting), agenda, attendees, minutes, decisions, **action items → tasks** automatically; carry forward open items; distribute minutes by email.
- **Events:** `meeting.minutes_published`, `meeting.action_assigned`.

### 13.12 🔎 Global Search & Command Palette `P1` 🏆
- Top-bar search + **Ctrl/Cmd+K** palette; results as you type, grouped: Projects · Users · Tasks · POs · Suppliers · Companies · Documents · RFIs · …
- Typo-tolerant, partial codes ("PO-104" → PO-1042; "chag" → Chaguanas), highlights matches.
- Prefixes `p:` `u:` `t:` `po:`; recently viewed; quick actions (New project, Invite user, Go to Audit…).
- Full search page with filters.
- **Permission-safe** (runs under RLS). Emails/roles of users shown only with `users.view`.
- Postgres full-text + `pg_trgm`; `global_search()` SECURITY INVOKER; target < 300 ms.

> [!NOTE]
> **📝 Notes — Modules**
> - _Module priorities to change, extra fields we track today:_
> -

---

## 14. 📄 Reports

All reports: parameters · on-screen preview · **branded PDF** (logo, colors, page numbers, generated by/at) · **Excel** · schedulable · exports audited.

| Report | Contents | Phase |
|---|---|---|
| 📰 **Weekly progress** 🟥 | % complete vs plan, completed this week, next week, milestones, delays + reasons, deliveries, issues, photos, health | `P3` |
| 🧑‍💼 **Executive portfolio summary** 🟥 | One page: all projects, health, progress, variances, top risks | `P3` |
| 📅 **Schedule variance / look-ahead** | Baseline vs actual, critical tasks, 3-week look-ahead | `P3` |
| 💰 **Cost report** | Budget, committed, actual, forecast, variance by cost code; EVM | `P3` |
| 📦 **Procurement status** | POs by status, value, supplier, late deliveries | `P3` |
| 🏭 **Supplier performance** | On-time %, spend, rating | `P3` |
| 🦺 **Daily log summary** | Logs for a date range, manpower totals, photos | `P3` |
| ❓ **RFI / submittal / CO / punch registers** | All items, status, impacts | `P4` |
| 🧾 **Activity / audit report** | Changes by project/user/date | `P3` |
| 🔑 **Login activity report** | Logins, failures, locations, suspicious | `P3` |
| 🧩 **Custom report builder** 🏆 | Pick data source, columns, filters, grouping, chart → save & schedule | `P5` |

**Scheduled reports:** e.g. "Weekly progress — all active projects — Mondays 07:00 — PDF — Directors". Delivered by email (SMTP) and stored in report history.

**AI summary** 🟩 `P6`: optional AI-written narrative ("Chaguanas is 4 days behind due to late steel; recovery plan…") for weekly reports — reviewed by the PM before sending.

> [!NOTE]
> **📝 Notes — Reports**
> - _Attach / describe current report formats to match:_
> -

---

## 15. 🤖 Automations `P4` 🏆 (monday.com recipes)

No-code **"When → If → Then"** builder, per project or organisation-wide.

| When (trigger) | If (condition) | Then (action) |
|---|---|---|
| Status changes to… | Priority is High | Notify user/role |
| Date arrives / passes | Project is… | Change status / assign |
| PO delivered | Amount > X | Create task / sub-task |
| Item created | Assignee is… | Move to phase / group |
| Approval decided | Cost code is… | Send email (template) |
| Every week on… | — | Generate report |

**Ready-made recipes:**
- When PO **delivered** → set linked task to "Ready to start" + notify assignee.
- When task **overdue 3 days** → notify PM + flag project health.
- When RFI **answered** → notify creator + reopen linked task.
- When daily log **missing at 18:00** → remind site supervisor.
- When change order **approved** → update budget + notify Procurement.

Rules: automations run as a **system actor** (audited as "Automation: <name>"), loop-protected, with a run history.

---

## 16. 🔌 Integrations & API `P5`+

| Integration | Purpose | Phase |
|---|---|---|
| ✉️ **SMTP / Resend** | All email | `P1` |
| 🌦️ Weather API | Daily log auto-fill, outdoor task risk | `P3` |
| 📆 Outlook / Google Calendar | Sync milestones, meetings, inspections | `P5` |
| 📗 QuickBooks / Xero / Sage | Push POs, pull invoices/actuals | `P5` |
| 📥 Excel / MS Project import | Onboard existing projects | `P5` |
| 💬 WhatsApp Business / SMS (e.g. Twilio) | Field alerts | `P6` |
| 🟪 Microsoft Teams / Slack | Channel notifications | `P6` |
| 📊 Power BI / BI tools | Read-only reporting views | `P6` |

**Public API:** REST `/api/v1`, scoped & hashed **API keys**, rate-limited, OpenAPI docs. **Webhooks:** subscribe to any domain event, signed (HMAC), retries, delivery log.

---

## 17. 🗄️ Data Model

> Every table includes: `id uuid pk`, `org_id`, `created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, `version` — unless marked *(append-only)* or *(system)*.

### Core & access
| Table | Key fields |
|---|---|
| `organizations` | name, logo_url, base_currency, timezone, settings jsonb |
| `profiles` | id = auth user, full_name, email, phone, job_title, avatar_url, role_id, status, mfa_required, last_login_at/ip/location, theme, timezone |
| `roles` | name, description, is_system, project_visibility, require_mfa |
| `role_permissions` | role_id, permission_key, scope (own/project/all), max_amount_base |
| `project_members` | project_id, user_id, project_role_id |
| `known_devices` *(system)* | user_id, device_hash, first/last seen, last_ip |
| `feature_flags` *(system)* | key, enabled, rules jsonb |

### Audit & events
| Table | Key fields |
|---|---|
| `auth_events` *(append-only, partitioned)* | see §10.1 |
| `audit_log` *(append-only, partitioned)* | see §10.2 + prev_hash, hash |
| `domain_events` *(system, partitioned)* | event_key, entity_type, entity_id, project_id, actor_id, payload jsonb, occurred_at, processed_at |

### Notifications & email
| Table | Key fields |
|---|---|
| `notifications` | user_id, event_key, title, body, entity link, project_id, actor_id, priority, read_at, done_at, snoozed_until, group_key |
| `notification_preferences` | user_id, event_group, in_app, email_instant, email_digest, push |
| `notification_settings` | user_id, digest_frequency, digest_time, quiet_hours jsonb, muted_projects uuid[] |
| `follows` | user_id, entity_type, entity_id |
| `push_subscriptions` | user_id, endpoint, keys |
| `email_settings` *(system)* | provider (smtp/resend), host, port, security, auth_type, username, secret_ref (Vault), from_name, from_email, reply_to, rate_per_min, fallback_provider |
| `email_templates` | key, subject, body (React Email ref), is_custom |
| `email_messages` *(system)* | to, subject, template_key, status, attempts, provider, provider_message_id, error, sent_at |
| `announcements` | title, body, level, starts_at, ends_at |

### Settings & reference
`currencies` · `exchange_rates` · `cost_codes` · `calendars` · `calendar_exceptions` (holidays) · `custom_field_definitions` (entity_type, key, label, type, options, required) · `saved_views` · `dashboard_preferences` · `recent_views`

### Projects & schedule
`projects` (code, name, client_company_id, type, site_address, lat/lng, status, health, pm_id, planned/actual dates, contract_value, currency, percent_complete, calendar_id, custom_fields jsonb) · `phases` · `tasks` (wbs_code, parent_task_id, assignee_id, status, priority, planned/actual/baseline dates, duration, percent_complete, is_milestone, constraint_type/date, total_float, is_critical, cost_code_id, custom_fields jsonb) · `task_dependencies` · `baselines` · `task_checklist_items` · `project_templates` (+ template phases/tasks/dependencies) · `project_kpi_snapshots`

### Collaboration
`comments` (entity, body, mentions, parent_id, reactions jsonb) · `attachments` · `presence` (Realtime, not stored)

### Directory
`companies` (type: client/subcontractor/supplier/consultant/authority) · `contacts` · `company_compliance_docs` (type, expiry_date)

### Procurement & cost
`purchase_requests` · `purchase_request_items` · `supplier_quotes` · `purchase_orders` · `po_line_items` · `po_task_links` · `deliveries` · `approval_rules` · `approvals` · `budget_lines` · `budget_changes` · `cost_entries` · `forecast_lines` · `change_events`

### Documents & field
`document_folders` · `documents` · `document_versions` · `markups` · `pins` · `transmittals` · `daily_logs` · `daily_log_manpower` · `site_photos` · `inspection_templates` · `inspections` · `inspection_items` · `safety_incidents`

### Control
`rfis` · `submittals` · `submittal_revisions` · `change_orders` · `punch_items` · `meetings` · `meeting_items`

### Reports & automation
`report_definitions` · `report_schedules` · `report_runs` · `automations` · `automation_runs` · `api_keys` · `webhooks` · `webhook_deliveries`

> [!NOTE]
> **📝 Notes — Data Model**
> - _Extra fields we track today that must be included:_
> -

---

## 18. 💱 Currency & Locale

| Setting | Value |
|---|---|
| Base currency | **TTD** (TT$) |
| Also active | **USD** (US$); others (EUR, GBP, CAD…) can be enabled |
| Time zone | `America/Port_of_Spain` |
| Date / week | `29 Dec 2026`, week starts Monday |
| Number format | `en-TT` |

- Each project has a currency; each money record stores **amount, currency, exchange rate to base (locked at transaction date), amount in base**.
- Exchange rates maintained by Admin/Procurement (manual) with history; automatic rate feed 🟩 `P5`.
- Dashboards/reports toggle: **Base (TT$) · Project currency · Original**.
- Helpers: `formatMoney()`, `convert()` in `lib/currency.ts`.

---

## 19. 🚀 Production Readiness

### 19.1 Environments
| Env | Purpose | Data |
|---|---|---|
| 🧪 **Local** | Development | Seed/demo data |
| 🟡 **Staging** | Test with PMs before release; preview link per change | Realistic fake data |
| 🟢 **Production** | Live use | Real data — never used for testing |

Each environment has its **own Supabase project and secrets**.

### 19.2 CI/CD (GitHub Actions) — nothing ships if a check fails ⚠️
Type-check · lint · unit tests · **RLS tests (pgTAP)** · end-to-end tests (Playwright) · accessibility (axe) · **Lighthouse budgets** · migration dry-run · dependency scan · build. Migrations auto-applied on deploy.

### 19.3 Testing strategy
- **Unit:** permissions, currency, CPM/critical path, earned value, KPI formulas, notification rules.
- **Database:** every role × table read/write matrix (pgTAP); audit append-only; hash chain.
- **E2E:** login & lockout, invite flow, task update → toast + email, PO approval flow, search permissions, report generation.
- **Load test (k6):** 50 projects, 50k tasks, 1M audit rows, 100 concurrent users.
- **User acceptance:** PMs and Procurement sign off each phase on staging.

### 19.4 Monitoring & alerting
- **Sentry** (errors + performance) · **Vercel Speed Insights** (real-user speed) · **uptime monitor** (1-min checks, SMS/email on downtime) · `/api/health` endpoint · job failure alerts (Inngest) · email delivery failure alerts · public/internal **status page**.

### 19.5 Backups & disaster recovery
- Daily backups + **point-in-time recovery** (Supabase paid plan); Storage backed up.
- Targets: **RPO ≤ 5 min · RTO ≤ 4 h** (adjust in notes).
- **Restore drill** before launch and quarterly; documented runbook.

### 19.6 Security hardening checklist
- [ ] RLS on every table + pgTAP tests passing
- [ ] Service-role key server-only; secrets in Vercel/Supabase env, never in git
- [ ] Rate limits on login, invite, search, export, API
- [ ] Security headers: CSP, HSTS, X-Frame-Options, Referrer-Policy
- [ ] File upload type/size checks; optional virus scan
- [ ] Admin 2FA enforced
- [ ] Dependabot + Supabase security advisor clean
- [ ] SPF, DKIM, DMARC set for sending domain
- [ ] Independent penetration test before go-live

### 19.7 Go-live checklist
- [ ] Custom domain + SSL
- [ ] SMTP configured and test email received
- [ ] Company settings, logo, currencies, cost codes, calendar & holidays loaded
- [ ] Roles reviewed, users invited
- [ ] Existing projects imported
- [ ] Demo data removed
- [ ] Backups verified + restore drill done
- [ ] Monitoring & alerts active
- [ ] Pilot project run 2–4 weeks; feedback addressed
- [ ] User guide + admin guide published; in-app feedback button live

### 19.8 Support
In-app **"Send feedback"** (captures page + screenshot) · help centre · admin guide · release notes in "What's new".

> [!NOTE]
> **📝 Notes — Production**
> - _Who is on call / support contact:_
> - _Agreed RPO / RTO:_
> -

---

## 20. 🗺️ Build Roadmap

> Give Cursor **one step at a time**. Each phase ends with a ✅ "Done when" test.

### 🟪 Phase 0 — Foundation setup
- **0.1** Create Next.js app (TS strict, Tailwind, ESLint, Prettier), shadcn/ui, libraries; git; `docs/SPEC.md`; `.cursor/rules/project.mdc` (Appendix B).
- **0.2** Supabase (local CLI + staging), env files, Supabase clients (server/client/admin), IP & UA header forwarding.
- **0.3** Design system tokens, fonts, dark mode, base components (§6.5), AppShell, branded error/404 pages.
- **0.4** CI pipeline (§19.2), Sentry, preview deployments, TanStack Query provider, Inngest setup.
- ✅ *Done when:* branded empty app deploys to staging with CI green and Lighthouse ≥ 90.

### 🟥 Phase 1 — Secure core, projects, schedule, alerts
- **1.1** Org, profiles, roles, permissions, settings, currencies, calendars (+ TT holidays) migrations & seed.
- **1.2** Auth: login, logout, lockout, idle timeout, 2FA, sessions & devices.
- **1.3** Audit core: auth_events, audit_log (partitioned), triggers, append-only, hash chain, suspicious-login rules.
- **1.4** Permissions: `has_permission()`, RLS pattern, `<Can>`, pgTAP tests.
- **1.5** Domain events outbox + Inngest consumer skeleton.
- **1.6** Email system: provider abstraction (SMTP + Resend), Settings → Email screen with test button, Vault secrets, queue, retries, delivery log, React Email templates; invites & password reset via our pipeline.
- **1.7** Admin → Users (invite, bulk invite, manage) and Roles & Permissions grid.
- **1.8** Admin → Audit screens.
- **1.9** Directory: companies & contacts (clients first).
- **1.10** Projects: wizard, list, workspace shell, team, templates, custom fields, saved views.
- **1.11** Tasks: Table, Board, task drawer, checklists, comments/@mentions, presence, edit-conflict handling.
- **1.12** Gantt: dependencies, constraints, calendars, CPM/critical path, baselines, drag-reschedule.
- **1.13** Notification engine: rules, batching, preferences, Inbox, toasts, badges, instant email, reminders.
- **1.14** Global search + command palette.
- **1.15** Dashboards v1 (schedule): Project + Portfolio + My Work; KPI snapshots.
- **1.16** Seed demo data; E2E tests; performance pass.
- ✅ *Done when:* Admin configures SMTP and invites a PM (email arrives); PM creates a project from a template; Site Staff updates a task → PM gets a toast **and** email; all actions appear in Audit with IP/location; Viewer is blocked by UI **and** database; search finds "chag"; dashboards show S-curve and health; CI green.

### 🟧 Phase 2 — Procurement & cost
- **2.1** Suppliers & supplier scorecard · **2.2** Cost codes & budget · **2.3** Purchase requests · **2.4** POs (multi-currency, linked tasks, PO PDF) · **2.5** Approval rules & approvals with amount limits + escalation · **2.6** Deliveries + delivery-to-task risk · **2.7** Cost entries, forecast, EVM · **2.8** Cost/supply KPIs, Procurement dashboard, budget alerts · **2.9** Email digests, in-record alerts, announcements.
- ✅ *Done when:* a USD PO linked to a task routes for approval, escalates after 48 h, a late delivery flags the task 🟠 and alerts PM + Procurement, and budget shows correctly in TT$.

### 🟨 Phase 3 — Documents, field & reports
- **3.1** Documents & revisions · **3.2** Daily logs (copy from yesterday, weather) · **3.3** Photos & Site Mode · **3.4** Calendar view & look-ahead · **3.5** Report engine + core reports · **3.6** Scheduled reports · **3.7** Workforce chart, photos on dashboard, map.
- ✅ *Done when:* weekly progress PDF is generated and emailed automatically on Monday 07:00.

### 🟩 Phase 4 — Field control & automation
- **4.1** RFIs · **4.2** Submittals · **4.3** Change events & change orders · **4.4** Punch list · **4.5** Inspections/QA · **4.6** Meetings · **4.7** Automations builder + recipes · **4.8** Drawing markups & pins · **4.9** Trash/restore.

### 🟦 Phase 5 — Scale & integrate
PWA + push + offline drafts · Excel/MS Project import · calendar sync · accounting integration · custom report builder · subcontractor compliance · safety module · payment applications · exchange-rate feed · public API & webhooks.

### ⬛ Phase 6 — Extend
Client & subcontractor portals · WhatsApp/SMS/Teams/Slack alerts · BI connector · AI summaries & assistant · native mobile app (if needed).

> [!NOTE]
> **📝 Notes — Roadmap**
> - _Target dates per phase:_
> -

---

## 21. 🧑‍💻 Cursor Playbook

**Prompt patterns**
- 🏗️ *"Read @docs/SPEC.md. Build Phase 1, Step 1.6 (Email system) only. Follow §11.6 exactly. Don't build anything else."*
- 🔍 *"Review the code against §9.4 of @docs/SPEC.md. List any table without RLS or any Server Action without a permission check."*
- 🧪 *"Write Playwright tests for the Phase 1 'Done when' criteria."*
- ⚡ *"Audit this route against §7 performance budgets and fix anything over budget."*
- 🧩 *"Add a new module 'Equipment' using Appendix A. Show me the filled-in template first, then build it."*

**Tips**
- Ask Cursor to **list every file changed and anything assumed or skipped** after each step.
- Commit after every working step; small commits are easy to undo.
- If Cursor drifts, re-attach `@docs/SPEC.md` and the specific section.
- Record decisions in Appendix F so the spec stays the source of truth.

---

## Appendices

### Appendix A — New Module Template

Copy this block to add any future module (e.g. Equipment, Timesheets, Warranty):

```markdown
### 13.X <emoji> <Module Name> `P?`
**Purpose:** <one sentence>
**Users:** <roles who use it>
**Features:**
- ...
**Key data (tables & main fields):**
- ...
**Screens:** list · detail · form · dashboard widgets
**Permissions:** `<module>.view|create|edit|delete|approve|export|manage`
**Events (add to §11.4):** `<module>.<event>` → who is notified, channels, priority
**Dashboard KPIs (add to §12):** ...
**Reports (add to §14):** ...
**Search (add to §13.12):** fields searchable
**Automations (add to §15):** triggers/actions offered
**Audit:** attach audit trigger to all tables ✔
**Acceptance (Done when):** ...
**📝 Notes:** ...
```

### Appendix B — Cursor Rules File

Save as `.cursor/rules/project.mdc`:

```markdown
---
description: Project rules for PM-TU
alwaysApply: true
---
- Source of truth is docs/SPEC.md. Build only the step requested.
- Next.js 15 App Router, TypeScript strict, Tailwind, shadcn/ui, Supabase, TanStack Query.
- Feature modules live in src/modules/<module>/ (components, server, schemas, permissions, events).
- All DB changes as SQL migrations in supabase/migrations. Every table: id, org_id, audit columns, deleted_at, version, RLS enabled, audit trigger attached.
- Write path: zod validate → permission check → write → emit domain event → typed result.
- Never expose the service-role key or SMTP secrets to the client.
- Money = numeric(16,2) + currency; store UTC; display America/Port_of_Spain, 29 Dec 2026.
- Use design tokens and status colors from SPEC §6; every screen has skeleton, empty and error states.
- Optimistic updates for user edits; lazy-load heavy libraries; respect §7 performance budgets.
- Notifications only via the notification engine (never send email directly from UI code).
- After each step: list files changed, assumptions, and how to test.
```

### Appendix C — Permission Keys
`projects.*` · `tasks.*` · `schedule.*` · `directory.*` · `procurement.*` · `budget.*` · `documents.*` · `field.*` · `rfis.*` · `submittals.*` · `change_orders.*` · `punch.*` · `meetings.*` · `reports.*` · `automations.*` · `users.*` · `roles.*` · `audit.*` · `settings.*` · `email_settings.manage` · `integrations.*`

### Appendix D — KPI Formulas
| KPI | Formula |
|---|---|
| Task % complete | Entered 0–100 (milestones 0/100) |
| Project % complete | Duration-weighted (or cost-weighted per project setting) |
| Planned % (today) | From active baseline, same weighting |
| Schedule variance (days) | Forecast finish − baseline finish |
| Committed | Σ approved/sent/delivered PO `total_base` |
| Actual cost | Σ `cost_entries.amount_base` |
| Cost variance % | (EAC − revised budget) / revised budget |
| PV / EV / AC | Budget × planned % / Budget × actual % / Actual cost |
| SPI / CPI | EV ÷ PV / EV ÷ AC (🟢 ≥ 1.0 · 🟠 0.90–0.99 · 🔴 < 0.90) |
| EAC | Budget ÷ CPI (or manual forecast) |
| On-time delivery % | Deliveries on/before expected ÷ all deliveries (90 days) |
| Critical path | CPM forward/backward pass; total float = 0 |

### Appendix E — Glossary
**WBS** work breakdown structure · **CPM** critical path method · **Baseline** frozen original plan · **SPI/CPI** schedule/cost performance index · **EAC** estimate at completion · **RFI** request for information · **Submittal** shop drawings/samples for approval · **Change order** approved change to contract scope/cost/time · **Punch list** defects to fix before handover · **Transmittal** formal record of documents issued · **Look-ahead** short-range (3-week) field plan · **RLS** row level security · **SMTP** standard protocol for sending email · **Outbox** table of events processed by background jobs.

### Appendix F — Decision Log
| # | Date | Decision | Reason | By |
|---|---|---|---|---|
| D1 | 24/11/2026 | Email + password login (no SSO) | Simplicity | _[name]_ |
| D2 | 24/11/2026 | Base currency TTD, multi-currency enabled | Local + USD suppliers | _[name]_ |
| D3 | 24/11/2026 | Email via SMTP (Resend optional) | Use company mail server | _[name]_ |
| D4 | | | | |

### Appendix G — Open Questions
| # | Question | Owner | Status |
|---|---|---|---|
| Q1 | Final app name & logo? | | 🟡 Open |
| Q2 | Which SMTP provider (Microsoft 365, Google, other)? | | 🟡 Open |
| Q3 | Approval limits (TT$) per role? | | 🟡 Open |
| Q4 | Standard cost code list to use? | | 🟡 Open |
| Q5 | Current weekly report format to replicate? | | 🟡 Open |
| Q6 | Offline mode needed on day one? | | 🟡 Open |

### Appendix H — Change Log
| Version | Date | Changes |
|---|---|---|
| 1.0 | 24/11/2026 | Initial spec: auth, roles, audit, projects, tasks, procurement, reports |
| 1.1 | 24/11/2026 | Added dashboards & KPIs, global search |
| 2.0 | 24/11/2026 | Full rewrite: industry best practices, scalability framework, notification engine + SMTP, speed & polish standards, production readiness, new modules (directory, submittals, meetings, inspections, automations), Cursor rules |

---

<div align="center">

🏗️ **PM-TU** — built to be fast, clear and accountable.
_Keep this document updated: it is the single source of truth._

</div>
