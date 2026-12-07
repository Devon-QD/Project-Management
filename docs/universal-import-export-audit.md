# Universal Import / Export — Phase 1 Assessment

**Date:** 28/11/2026 (America/Port_of_Spain)  
**Scope:** Read-only consolidation of three parallel audits (formats/MPXJ, data model, UX/SPEC/roadmap).  
**Status:** Assessment only — **no new import features implemented** in this pass.  
**Live interoperability SoT:** [`docs/project-import-export.md`](./project-import-export.md) (ahead of SPEC’s Excel/MS Project = `P5`).  
**Product SPEC:** [`docs/SPEC.md`](./SPEC.md) §13.2 / §16 still lists import as Phase 5.

**Audit sources (agent transcripts):**

| Part | Focus | ID |
|------|--------|-----|
| A | Formats / MPXJ | `0f98f8f9` |
| B | Intermediate model vs brief §5 | `b4136e66` |
| C | UX / SPEC / roadmap | `6c6aa875` |

---

## 1. Executive verdict

PM-TU already has a **working schedule interchange engine**, not a blank slate:

```
file → detect → parse → CanonicalSchedule → wizard (preview / ack) → applyCanonical → stores
         └─ .mpp only: in-image JRE + MPXJ 16.11.0 → MSPDI ──┘
```

- **Import:** MSPDI (full), MPP/MPX/MPT + Asta/Phoenix/GanttProject/Planner via MPXJ→MSPDI (full when JRE+jar ready), CSV/XLSX (partial), XER + cheap P6 XML (partial, Node — not MPXJ).
- **Export:** MSPDI + optional XER via MPXJ. Native `.mpp` **write** is unavailable (MPXJ 16.11 has no `MPPWriter`).
- **Modes:** append (default; match once the project has imported tasks), match by `import_uid` then WBS (1.49.0), replace (typed `REPLACE` + JSON snapshot + undo).
- **Intermediate model:** `CanonicalSchedule` already exists and is the right unified shape for brief §5.

The Universal brief §§6–13/15 mostly **extends** this surface (selective compare, Centre UI, export parity, `.pmtu`, finer permissions). It does **not** require redesigning the pipeline, inventing a second task mapper, or adding a separate MPXJ compose service.

Biggest blockers before claiming “universal update/compare”: selective diff + accept/reject, protect in-app fields on match, permission/doc alignment, workers=8 vs sync apply, and the 500-task / 8 MB caps.

---

## 2. Format capability matrix

Legend: **Full** | **Partial** | **Unsupported**. † = gated on JRE + jar + QA flag.

| Format | Import | Export | Evidence | Notes |
|--------|--------|--------|----------|-------|
| **MPP** | **Full**† | **Unsupported** | `mpp-sidecar.ts`, `MppConvert.java`, wizard `accept` | OLE → `java -jar vendor/mpxj-convert.jar` → MSPDI → `parseMspProject`. Scale **refuses** `.mpp`. No `MPPWriter`. |
| **MSPDI** (`.xml`) | **Full** | **Full** | `msp-xml.ts`, `exportScheduleXmlAction` | Canonical interchange shape. 500-task / 8 MB caps. |
| **MPT** | **Full**† | Unsupported | `detect.ts` / convert | Same MPXJ→MSPDI path as MPP. |
| **MPX** | **Full**† | Unsupported‡ | `sample.mpx` fixture | Same convert path. ‡MPXJ can write MPX; app does not expose it. |
| **XER** | **Partial** | **Partial**† | `p6-xer.ts` import; `exportScheduleXerAction` | Import: Node mapper. Export: MSPDI→MPXJ `--format xer`. Scale refuses `.xer` import. |
| **PMXML / P6 XML** | **Partial** | Unsupported‡ | `p6-xml.ts` | Cheap Activity/WBS/Relationship/Calendar mapper — **not** MPXJ. ‡Jar can `--format pmxml`; not wired in UI (one export path = XER). |
| **PP / PPX** (Asta / Phoenix) | **Full**† | Unsupported | `MPXJ_CONVERT_EXT` | Detect + convert; no dedicated fixture (convert fails honestly on garbage). |
| **GAN / Planner** | **Full**† | Unsupported | same | Detect + convert via MPXJ. |
| **CSV** | **Partial** | Unsupported‡ | `csv-schedule.ts` | Title/dates + optional WBS/preds/%/resource/constraint/actuals. No calendars/baselines. ‡Other CSV exports (registers/audit) are outside the schedule engine. |
| **XLSX** | **Partial** | Unsupported | same column model | Legacy `.xls` refused. |
| **JSON** | Partial§ | Unsupported | `apply.ts` pre-mode snapshots | §Backup to `file_objects` only — not interchange. |
| **PMTU** (`.pmtu`) | Unsupported | Unsupported | — | Brief §11; not implemented. |
| **Phoenix / Asana / Procore** | Unsupported | Unsupported | — | Brief objective; not in `ImportFormat`. |

`ImportFormat` enum today: `msp_xml | mpp | csv | excel | p6_xer | p6_xml` — `src/modules/schedule/import/types.ts`.

### MPXJ vs what the app exposes

| Item | Detail |
|------|--------|
| Version | **16.11.0** (`vendor/mpxj-convert.version`, `pom.xml`) |
| Artifact | Shaded `vendor/mpxj-convert.jar`, Main-Class `pmtu.MppConvert` |
| Invocation | Node `spawnSync` → in-process sidecar (**not** a separate container) |
| Reader | `UniversalProjectReader` → `MSPDIWriter`; only **`.mpp`/OLE** routed by `detectImportFormat` |
| Writers used by app | None via MPXJ — Node writes MSPDI |
| Library can read (unused) | MPX, MPT, Asta, Phoenix, GanttProject, full PMXML, many others |
| Library can write | MPX, MSPDI, PMXML, XER, Planner, SDEF, JSON — **no MPP** |

**Fixtures:** `fixtures/schedule/mpp9task.mpp` (+ README). In-code generators: `sampleMspXml()`, `sampleP6Xer()`. QA: `e2e/schedule-import.spec.ts`, `scripts/qa-mpp-sidecar.mjs`, unit tests under `src/modules/schedule/import/*.test.ts`.

---

## 3. Intermediate model capability vs brief §5

**Reuse:** `CanonicalSchedule` / `CanonicalTask` in `src/modules/schedule/import/types.ts` → parsers → `applyCanonical` (`import/apply.ts`) → live stores (`src/lib/persistence/schema.ts`).

Legend: **Full** = stored + import maps · **Partial** = model/CPM/UI yes but import limited or not persisted · **Unsupported** = no durable field / not on import path.

### Project information

| Brief field | Status | Notes |
|-------------|--------|-------|
| Name | Partial | `CanonicalSchedule.name`; rename on MSP match/replace; create-from-import uses file title |
| Description | Unsupported (import) | `Project.description` exists; not filled from schedule file |
| Identifiers | Partial | App owns `code`/`id`; file UIDs → `import_uid` / `msp_uid` |
| Start / finish | Partial | `setProjectDates` from task span if null |
| Status / data date / status date | Unsupported | No columns / not mapped |
| Currency | Unsupported (schedule) | Cost currency warning only |
| Project calendars | **Full** | `schedule_calendars` + weekdays/exceptions |
| Custom fields | Partial | Import writes **task** custom fields; project CF separate |
| PM / responsible | Unsupported (import) | Optional work-resource → assignee heuristic |

### Tasks & scheduling

| Brief field | Status | Notes |
|-------------|--------|-------|
| External UIDs | **Full** | `import_uid`; match by UID, then WBS (1.49.0) |
| WBS / summary / nested | **Full** | `wbs_code` + `parent_id` from outline |
| Milestones / planned / actual / % | **Full** | date-only; `progress` 0–100 |
| Early / late / total & free float / critical | Partial | CPM computes; **not persisted**; import keeps file dates |
| Original / remaining duration / physical % | Unsupported | Duration derived; Remaining* / Physical% stashed when present |
| Constraints / task calendars / notes | **Full** | ASAP…FNLT; `calendar_id`; notes → `description` |
| Deadlines / manual vs auto | Unsupported | Explicit unsupported |

### Dependencies

| Brief field | Status | Notes |
|-------------|--------|-------|
| FS / SS / FF / SF | **Full** | `task_dependencies.type` + CPM |
| Lead / lag | Partial | Whole `lag_days` only |
| Lag units | Partial | Converted to days; remainder reported |
| Multiple preds/succs | **Full** | |
| Relationship IDs | Unsupported | Row `id` only |
| External / cross-project | Unsupported (import) | Masters use `master_interface_links` **outside** import |
| Cycles | Partial | Skipped + listed |

### Resources & financial

| Brief field | Status | Notes |
|-------------|--------|-------|
| Names / UIDs / types / assignments | Partial→Full | Resources + units assignments; heatmap for work |
| Rates / max units | Partial | Standard rate + `max_units`; no overtime / levelling |
| Planned/actual/remaining/budget costs | Unsupported (as budget) | `tasks.cost_amount` only; never writes budget/PO |
| Cost accounts | Unsupported | |

### Baselines

| Brief field | Status | Notes |
|-------------|--------|-------|
| Primary named + per-task baseline dates | Partial / Full | One named `schedule_baselines` (“Imported · …”) + `baseline_start`/`baseline_due` |
| Baseline2–10 / duration / cost | Unsupported | Stashed as `extra_baseline_n` |
| Import-as-baseline-only mode | Unsupported | Modes = append / match / replace only |

### Masters (brief §10)

| Concern | App | Import path |
|---------|-----|-------------|
| `master_schedules` + members | Full | Not written |
| `master_interface_links` | Full (FS/SS/FF/SF + lag, CPM overlay) | Not written |
| WBS prefix on members | Full | N/A to file import |

### Persistence note (import-relevant)

After apply, import actions call **`flushPersistence(null)`** so multi-worker deployments see new rows. Write-behind without flush is a known failure mode. Caps (1.27.0) live in `src/modules/schedule/import/limits.ts` and come from env: 100 MB uploads by default (`PM_TU_IMPORT_MAX_MB`, at most 250), 32 MB for formats still read whole, 50,000 tasks (`PM_TU_IMPORT_MAX_TASKS`). Truncation is listed, never silent.

Since 1.27.0 the wizard goes through `/api/import/*`: a chunked upload staged on the data volume (`staging.ts`), then a background job (`jobs.ts`, table `schedule_import_jobs`) that streams Project XML, unpacks a ZIP safely (`zip-extract.ts`) or converts an .mpp, and saves through `commitRamChange` in `sync.ts`: one transaction with batched inserts, rolled back in SQL and RAM on failure or cancel. Progress goes out on the live stream (`pm_tu_import`). The older server actions in `actions.ts` still work for small payloads.

---

## 4. What to reuse / not redesign

### Reuse as-is

| Piece | Why |
|-------|-----|
| `CanonicalSchedule` → wizard → `applyCanonical` | Single mapper principle; format-agnostic |
| MSPDI as interchange shape | Inspectable; full Node parse/export already |
| MPXJ only as MPP→MSPDI converter | Avoid parallel task mappers; jar already uses `UniversalProjectReader` |
| Append / match (WBS→UID) / replace + JSON snapshot + undo | Correct safety posture |
| Unsupported-field ack + stash | Honest non-silent drop |
| CPM-vs-file overlay (file dates kept) | `cpm-compare.ts` |
| Export UID stability (`import_uid` / `msp_uid`) | Round-trip identity |
| Masters / interface links as separate SoT | Imported projects stay normal projects |
| In-image JRE (not a second compose service) | Already prod architecture on 10.1.1.40 |
| Honest limits | Date-only, day lag, no levelling, no budget-from-import, 500 cap until raised |

### Do **not** redesign

1. **`ParsedSchedule` / `CanonicalSchedule` → wizard → `applyCanonical`** pipeline.
2. **In-image JRE + pinned jar** (do not add a Docker MPXJ sidecar service).
3. Hierarchy via `parent_id` + stored `wbs_code`.
4. Deps as typed edges with day lag; calendars as working-day patterns; resources ≠ user assignee.
5. One-source `master_interface_links` (never copy interface edges into tasks).

### Extend carefully (later phases)

- Route more MPXJ-readable binaries through convert→MSPDI (or thin Node adapters like existing XER/P6 XML) — **same wizard**.
- Unify Scale onto `parseSchedule` / same accept list (today Scale refuses `.mpp`/`.xer` and assumes XML = MSPDI).
- Grow export via MPXJ writers or Node exporters — **not** a second apply path.

---

## 5. Prioritized gaps (P0 / P1 / P2)

### P0 — Must resolve before claiming “universal” update/compare

1. **Selective schedule comparison / re-import** (brief §9) — No add/remove/rename/duration/progress/dep diff UI; no accept/reject. Only all-or-nothing `match`/`replace`.
2. **Protect in-app data on update** (brief §9) — Replace soft-skips locked/contract/time-bar tasks; match still overwrites matched schedule fields. No protection matrix for comments/docs/procurement/custom.
3. **Permission model mismatch** (brief §15) — Code: import ≈ `schedule.manage`, export ≈ `schedule.view`; Scale uses `projects.edit`. Doc line in `project-import-export.md` §6 (`projects.edit`/`tasks.create`) ≠ code. No granular import/export/baseline keys.
4. **Prod concurrency** — Brief assumes `PM_TU_WORKERS=1`; Portainer example uses **`PM_TU_WORKERS=8`**. Apply is sync in-request; relies on `flushPersistence` after import.
5. **Scale vs capacity** — Hard **500-task** / **8 MB** caps vs brief “hundreds/thousands”; truncation is honest but not a scalable engine.

### P1 — Centre / formats / export parity

6. **Central Import/Export Centre** (brief §6) — Features split across Schedule dialog + Scale; no multi-file, export history, downloadable validation reports, or format gallery page.
7. **Missing import modes** (brief §7) — No baseline-only, compare-without-apply, selected tasks/WBS, multi-project, restore package.
8. **Preview richness** (brief §8) — Missing critical-path summary, cost totals, duplicate-ID report, downloadable validation report, saved mapping templates, warn-vs-block split.
9. **Export surface** (brief §12) — MSPDI only; no XER/PMXML/CSV/XLSX/JSON/PMTU; no subset export.
10. **Native `.pmtu`** (brief §11) — Absent.
11. **Background / resumable imports** — UI cancel only; Scale `import_jobs` is light, not large-file background processing.
12. **Security hardening** (brief §15) — Regex MSPDI parse; no dedicated XXE/ZIP-bomb/formula-injection story or import-specific rate limit.

### P2 — Later / polish

13. Advanced UX profiles, health scores, change timelines beyond undo-last.
14. Masters polish on import (auto interface links) — architecture already unified; avoid parallel structures.
15. SPEC lag — still says import is `P5` / “MS Project XML”; should cite this doc + `project-import-export.md`.
16. MPP write — out of scope (library limitation).
17. Asta / Phoenix / Asana / Procore — not in matrix.

---

## 6. Phased roadmap (brief Phase 1–8, grounded)

| Brief phase | Grounded plan | Depends on |
|-------------|---------------|------------|
| **1 — Audit** | **This document.** Capability matrix + gaps + reuse rules. | — |
| **2 — Extend MPXJ formats** | Keep one convert path: jar → MSPDI → existing parsers. Add formats only as convert-to-canonical adapters (pattern: `p6-xer.ts` / `p6-xml.ts`). Prod already has JRE in image. | Phase 1 |
| **3 — Unified model + validation** | Formalize existing `CanonicalSchedule` as the intermediate model; richer validation report types; careful cap raise; transactional apply on Postgres SoT. | Phase 1 |
| **4 — Universal Centre UI** | **Enhance** `ScheduleImportBar` / wizard into a Centre shell (or route reusing same actions). Keep drag-drop, detect, remap, unsupported ack. Add history + downloadable reports. Do not fork a Scale-only engine. | 3 recommended first |
| **5 — Compare / re-import** | Build on `match` + `import_uid`/`wbs_code` + pre-mode JSON snapshots. Diff engine + selective apply **before** new match keys. Gate destructive apply; protection matrix. | 3 |
| **6 — Native `.pmtu`** | New workstream; schedule-only v1 first; ZIP + manifest + checksums; reuse `file_objects`. | 3–5 |
| **7 — Security / permissions** | Split `schedule.import` / `schedule.export` (or align `*.export`); fix Scale gates; tighten XML/upload limits; audit all modes. | Can parallel early |
| **8 — Prod / perf on 10.1.1.40** | Verify JRE+jar in running container; import under current worker count; memory for convert+parse; temp dirs; no Homebrew paths. | After feature slices |

**Recommended near-term order (post-audit):**

1. Validation / model harden (Phase 3)  
2. Match-diff / selective apply (Phase 5)  
3. Permissions alignment (Phase 7 slice)  
4. Centre chrome (Phase 4)  
5. More formats (Phase 2)  
6. `.pmtu` (Phase 6)  
7. Production load test (Phase 8)  

Centre chrome without compare still leaves the biggest planner pain unmet. **Do not** redesign `ParsedSchedule`→wizard→`applyCanonical` or in-image JRE.

---

## 7. Docker / prod notes for 10.1.1.40

| Topic | Current state |
|-------|----------------|
| Host | Ubuntu test bench `10.1.1.40`; app `http://10.1.1.40:3001` (`PORTAINER_DEPLOYMENT.md`) |
| Topology | **Two containers:** `app` + `postgres`. **No MPXJ sidecar** — Java runs inside the app image |
| Dockerfile | Runner installs `default-jre-headless`; `JAVA_HOME=/usr/lib/jvm/default-java` |
| Compose | `docker-compose.production.yml` sets `JAVA_HOME`; jar must be in image build context |
| Sidecar resolve | `JAVA_HOME/bin/java` first, then Homebrew (Mac **dev-only**), then `PATH` |
| Workers | Production example: **`PM_TU_WORKERS=8`** (brief’s “currently 1” is outdated relative to Portainer doc). Cap warning: 16 workers OOM on ~16 GiB |
| Volumes | `pm-tu-data` → `/app/.data`; MPP temp under `os.tmpdir()` (`pmtu-mpp-`) |
| Import flush | `flushPersistence` after apply required for multi-worker visibility |
| Do not | Introduce macOS Homebrew OpenJDK into prod; add a third “mpxj” service; wipe volumes/DB for import work |

---

## 8. Recommended next implementation step

**Single recommendation:** Start **Phase 3 + the first slice of Phase 5** — harden validation/reporting on the existing `CanonicalSchedule` pipeline, then add a **match-mode schedule diff with selective accept/reject and an in-app field protection matrix**, still writing through `applyCanonical`.

Why this first:

- Unlocks the brief’s core “update existing project intelligently” promise without new formats.
- Reuses match keys (`wbs_code` / `import_uid`) and pre-mode JSON snapshots already shipped.
- Avoids Centre chrome theatre and format sprawl before planners can safely re-import.
- Leaves in-image JRE / MSPDI / wizard intact.

**Explicitly out of the next step:** new MPXJ formats, `.pmtu`, Centre page shell, Docker/compose changes, raising the task cap past 100,000 without a concurrency story, any DB reset or volume disruption.

---

## Appendix — key file map

| Path | Role |
|------|------|
| `docs/project-import-export.md` | Live interop architecture |
| `docs/SPEC.md` | Product roadmap (import still `P5`) |
| `src/modules/schedule/import/*` | Detect, parse, wizard, apply, export, sidecar |
| `src/lib/schedule/cpm.ts` | FS/SS/FF/SF + lag + constraints + float |
| `src/lib/permissions/catalogue.ts` | Real permission catalogue |
| `Dockerfile`, `PORTAINER_DEPLOYMENT.md`, `docker-compose.production.yml` | MPXJ on 10.1.1.40 |
| `fixtures/schedule/mpp9task.mpp` | MPP convert QA fixture |
| `vendor/mpxj-convert.jar` | Pinned MPXJ 16.11.0 shaded converter |

---

*Phase 1 deliverable complete. No code, Docker, volume, or DB changes were made for this assessment.*
