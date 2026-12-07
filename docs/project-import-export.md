# Project import / export — architecture

**PM-TU** schedule interchange with Microsoft Project, and later Primavera P6 / richer CSV.  
**Decision:** Microsoft Project **XML** (MSPDI) is the interchange shape. **Native `.mpp` is supported** on this Mac via the Java MPXJ sidecar: Homebrew OpenJDK 27.0.1.1 (`/opt/homebrew/opt/openjdk`) + pinned `vendor/mpxj-convert.jar` (MPXJ 16.11.0). Convert QA **26/11/2026 America/Port_of_Spain:** `java -version` ok; `java -jar vendor/mpxj-convert.jar --in fixtures/schedule/mpp9task.mpp --out …xml` wrote MSPDI with Task #1; that XML feeds the existing wizard. CSV / Excel, Primavera XER (and cheap P6 XML), match-by-WBS/UID, and replace-schedule stay in this slice.

This plan is the source of truth for schema, mapping, the import wizard, and honest limitations. Implementation must not silently drop fields and must not break existing projects.

**Interoperability consider items (live v1.0.60, 26/11/2026 America/Port_of_Spain).** CSV/Excel column remap in the wizard; unsupported fields stashed on the import batch (size-capped); per-task CPM vs file dates (file dates kept); export reuses `import_uid` / `msp_uid` (native `.mpp` write is **not** available — MPXJ 16.11 has no `MPPWriter`); overallocation heatmap vs `max_units` (not levelling); free float beside total slack; optional actual start/finish on the task; JSON snapshot before append/match as well as replace. Skip: Docker sidecar, resource levelling, hour-level engine, budget/PO/actual-cost from import.

---

## 1. Current schema and schedule (as of v1.0.38)

Live app: Next.js on `127.0.0.1:3000`, PGlite at `~/Projects/pm-tu/.data/pglite`. Entity registry: `src/lib/persistence/schema.ts`. New columns are `ADD COLUMN IF NOT EXISTS`; unknown fields land in `extra` jsonb so nothing is dropped on persist.

### 1.1 What already exists

| Concern           | PM-TU today                                                                                              | Notes                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Hierarchy         | `tasks.parent_id`                                                                                        | Subtasks in table/board/Gantt. Orphans sit at root.                                                                                        |
| WBS               | **Computed** at display (`buildGanttRows`, `orderTasksTree`)                                             | Not stored. Import cannot round-trip OutlineNumber/WBS.                                                                                    |
| Dates             | `start_date`, `end_date` (calendar `YYYY-MM-DD`)                                                         | Date-only; no start/finish _time_. First-set dates become `baseline_start` / `baseline_due`. Later moves need a reason.                    |
| % complete        | `tasks.progress` 0–100 integer                                                                           | Status is a separate enum (`todo` … `cancelled`), not MSP’s percent.                                                                       |
| FS / SS / FF / SF | `task_dependencies.type`                                                                                 | UI + CPM (`src/lib/schedule/cpm.ts`).                                                                                                      |
| Lead / lag        | `task_dependencies.lag_days` integer ±365                                                                | Negative = lead. Whole days only.                                                                                                          |
| Notes             | `tasks.description`                                                                                      | MSP Notes can map here.                                                                                                                    |
| Baselines         | Per-task `baseline_start` / `baseline_due` **and** named `schedule_baselines` snapshots (start/end only) | Gantt grey underline vs current.                                                                                                           |
| Assignee          | Single `assignee_id` / `assignee_name` (a user)                                                          | Not MSP resources.                                                                                                                         |
| Custom fields     | **Project**-level `custom_fields` + `custom_field_defs`                                                  | Not on tasks.                                                                                                                              |
| Working days      | Global TT Mon–Fri + fixed holidays (`src/lib/working-days.ts`)                                           | Not a project calendar. Outlook/Google “calendar” on Scale is mailbox sync, unrelated.                                                     |
| Costs             | Project `budget_lines` / `cost_entries` by cost code                                                     | Not on tasks. Committed = approved POs; actuals = Cost.                                                                                    |
| Constraints       | **None**                                                                                                 | `date_locked` is contractual lock, not MSP ConstraintType.                                                                                 |
| Import today      | Schedule wizard + `/projects/new` + Scale                                                                | `.xml` / `.mpp` (sidecar → XML) / `.csv` / `.xlsx` / `.xer`. Scale tab is still Excel/CSV/XML; native `.mpp` is Schedule wizard.           |
| XML parse today   | Full MSPDI `ParsedSchedule`                                                                              | Summary rows kept. WBS, predecessors, %, calendars, resources, baselines, constraints, notes. Cap 500; truncation is an unsupported field. |
| Apply modes       | Append (default), match by task ID then WBS, replace                                                              | Replace requires typing `REPLACE` and writes a JSON + baseline backup. Apply never wipes `.data`.                                          |
| Export today      | Schedule → Export XML                                                                                    | MSPDI download.                                                                                                                            |

### 1.2 Gaps this plan fills (schema + UI, then XML)

Required for a non-lossy XML round-trip of a construction programme:

1. Stored **WBS code** (and outline level for import parent reconstruction).
2. **Constraint type + date** on the task, visible in the drawer, fed into CPM.
3. **Project working calendars** (week pattern + exception dates) and optional task calendar.
4. **Schedule resources** + **task assignments** (units), distinct from the single user assignee.
5. **Task cost** as a schedule figure (not a silent budget line).
6. **Task custom fields** (MSP ExtendedAttribute → key/value).
7. **Named baseline from XML** BaselineStart/Finish, plus export of current named snapshot.
8. **Wizard** that previews the tree, mappings, and **unsupported fields** before apply.
9. **Export** Microsoft Project XML from the live schedule.

No breaking changes: new columns/tables only; existing tasks stay valid with null/default; CSV/XLSX title+dates still work and now accept optional WBS/Parent/Predecessors/%/Resource/Constraint. Default apply is **append**. Match updates in place. Replace is opt-in with typed confirm + backup.

---

## 2. Format strategy

```
.mpp/.mpt/.mpx/.pp/.ppx/.gan/.planner
         ──java -jar vendor/mpxj-convert.jar──►  MSPDI XML ──ParsedSchedule──►  same wizard
.xml     ──MSPDI──►  ParsedSchedule ──wizard──►  PM-TU tasks / calendars / resources
P6 XML   ──Node mapper (keep; no JRE)──►  same wizard  (not MPXJ PrimaveraPMFileReader)
.xer     ──Node mapper (keep; no JRE)──►  same wizard  (Activity/WBS/rels/cals)
.csv/.xlsx ──columns──►  Name, dates, WBS, Parent, Predecessors (3FS+2d), %, Resource, Constraint
PM-TU ──export──►  MSPDI XML  (+ optional XER via MPXJ --format xer; no .mpp write)
```

### 2.1 XML first (this slice)

Microsoft Project XML is text, inspectable, and already partially wired. The parser must read:

- `Project/Tasks/Task` including **summary** rows
- `PredecessorLink` (UID, Type, LinkLag)
- `Resources/Resource` and `Assignments/Assignment`
- `Calendars/Calendar` WeekDays + Exceptions
- BaselineStart / BaselineFinish (and Duration when present)
- ConstraintType / ConstraintDate
- PercentComplete, Notes, WBS / OutlineNumber / OutlineLevel
- ExtendedAttribute (custom)

Export writes the same subset so Project can File → Open the XML.

### 2.2 MPXJ / Java sidecar vs skip MPP

| Option                                                                 | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Skip native MPP**                                                    | `.mpp` is a closed OLE compound. There is **no working Node path** in this repo.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Java sidecar + MPXJ** (wired, QA’d 26/11/2026 America/Port_of_Spain) | `java -jar vendor/mpxj-convert.jar --in plan.mpp --out plan.xml`, then the **existing** XML parser / wizard — never a second task mapper. Homebrew `openjdk` 27.0.1.1 (keg-only; sidecar resolves `/opt/homebrew/opt/openjdk/bin/java`). Pinned jar is shaded MPXJ 16.11.0 (`pmtu.MppConvert`). Fixture convert: `fixtures/schedule/mpp9task.mpp` → MSPDI with Task #1. `mppSidecarStatus().ready` is `javaOk && jarOk` only after that QA. Garbage OLE still errors (convert failed), not a silent parse. |

Node `mpxj` bindings that shell out to Java are the same sidecar. Pure-JS MPP readers stay unused.

### 2.3 CSV / Excel and P6

| Format           | Status                | Notes                                                                                                                                                                                                                                                                                            |
| ---------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| CSV / Excel      | **Shipped**           | Title/Name + Start + Finish plus optional WBS, Parent, Predecessors (`3FS+2d`), %, Resource, Constraint, actual dates. **Mapping step remaps contractor headers.** Same `ParsedSchedule` / wizard. Missing columns listed as unsupported (plus calendars / baselines, which CSV does not carry). |
| Primavera P6 XER | **Shipped (subset)**  | Separate mapper (`p6-xer.ts`): PROJWBS, TASK, TASKPRED, CALENDAR (name only; `clndr_data` blob unsupported), RSRC, TASKRSRC. Remaining quirks listed (roles, UDF, expenses, steps, notebooks, resource curves, remaining/actuals).                                                               |
| P6 XML           | **Shipped (cheap)**   | Separate mapper (`p6-xml.ts`): Activity / WBS / Relationship / Calendar name. Not the MSP XML parser.                                                                                                                                                                                            |
| Native `.mpp`    | **Shipped (sidecar)** | See §2.2. Convert to MSPDI, then the XML wizard.                                                                                                                                                                                                                                                 |

---

## 3. Import wizard

Entry points (same engine — `parseSchedule` → `ParsedSchedule` → wizard → `applyCanonical`):

1. **Project → Schedule** — Import / Export XML (primary). Modes: append, match, replace.
2. **`/projects/new`** — Import control creates a blank project and applies the schedule (XML first; same parser).
3. **Settings → Scale → import** — same parsers; apply uses `applyCanonical`.

Flow:

1. **File** — `.xml` / `.mpp` / `.csv` / `.xlsx` / `.xer`. `.mpp` → Java sidecar convert to MSPDI, then this wizard. Unknown → error, no parse. Sidecar missing → refuse with the install gap.
2. **Detect** — MSPDI (`<Project>` + `<Task>`), P6 XML (`<Activity>` / `APIBusinessObjects`), XER (`ERMHDR` / `%T TASK`).
3. **Mapping** — MSP/P6 tags are fixed. **CSV/Excel columns are remappable**: each PM-TU field has a dropdown of file headers (contractor Excel rarely matches). Re-parse without re-upload.
4. **Preview** — WBS tree, dates, %, predecessor labels (`FS+2d`), resource names, calendar name, constraint, cost, baseline dates, **per-task CPM vs file dates** (`same` or `S+Nd F+Nd`). File dates are kept.
5. **Unsupported** — grouped list with counts and a sample. **Apply is disabled until the user acknowledges.** Truncation at 500 is listed here. Nothing in the file is dropped without appearing here. Apply **stashes** the same list (size-capped JSON) on `schedule_import_batches.unsupported_stash`.
6. **Mode** — default **Append**, or **Match** when the project already has imported tasks (1.49.0). **Match by task ID, then WBS** updates existing tasks in place: the file's task ID (stored as `import_uid`, from the same tool) first; WBS only onto tasks without an ID of their own (made in the app or from another tool). WBS first, then ID, when the file has no lasting IDs (CSV without an ID column) or none of its IDs is in the project. Match asks once per project who keeps progress (`projects.import_progress_from`: file | app); tasks made in the app are not pre-ticked for removal; each import stores `update_no` and `data_date` (the file's StatusDate / P6 data date), and a matched update with the file's progress moves the project's status date (undo restores it). Every import also stores the 14-point schedule check on the result and a review of what it changed against the schedule before it (`update_review`, 1.50.0; see [schedule-checks.md](schedule-checks.md)), shown in Import history. **Replace schedule** requires typing `REPLACE` and a named baseline. **Every mode** writes a JSON snapshot to `file_objects` (`pre-{mode}-…json`) before mutating. Live `.data` is never wiped.
7. **Apply** — creates or updates tasks (parents first), then links, resources, assignments, calendars, optional named baseline. Audit `schedule_imported`. Cap 50,000 tasks by default (`PM_TU_IMPORT_MAX_TASKS`).

Undo last import remains: deletes created tasks, restores match snapshots, restores replace-deleted tasks.

---

## 4. Field mapping

MSP XML → PM-TU. Export is the reverse unless noted.

### 4.1 Hierarchy and WBS

| MSP                                 | PM-TU                                                                   | Rules                                                                                                                                                               |
| ----------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OutlineLevel`                      | Reconstruct `parent_id` (level N parent = previous task with level N−1) | Source of truth after import is `parent_id`, not the number.                                                                                                        |
| `OutlineNumber` / `WBS`             | `tasks.wbs_code`                                                        | Prefer WBS if both present. Display: stored code if set, else computed `1.2.3` from the tree.                                                                       |
| `Summary` = 1                       | Still a task (`parent_id` children exist)                               | **Do not skip.** Today’s parser skipping summaries is a bug relative to this plan. Dates may be rolled up in Project; we store them and still roll up in Gantt.     |
| `IsNull` = 1                        | Skip                                                                    | Counted in unsupported (`null_task`).                                                                                                                               |
| `UID` / `ID`                        | Import map only (`tasks.import_uid`)                                    | PM-TU ids stay UUIDs. **Export reuses** a unique positive-integer `import_uid` when present; otherwise the next free integer. Same for calendar/resource `msp_uid`. |
| Indent / `parent_id` already in app | Unchanged                                                               | Manual subtasks keep working.                                                                                                                                       |

Honest limit: MSP can have a WBS mask (`WBSMask`) and codes that do not match outline. We store the string; we do not enforce the mask.

### 4.2 Dates and % complete

| MSP                            | PM-TU                                                          | Rules                                                                                                                                                                                                                                                                                                                  |
| ------------------------------ | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Start` / `Finish`             | `start_date` / `end_date`                                      | Date-only, timezone `America/Port_of_Spain` calendar date (take the XML date part). Times discarded → unsupported `task_time` if the time is not 00:00 or the project default start/finish. **Apply never rewrites these to CPM dates.** The wizard shows per-task “CPM would move start/finish” as a warning overlay. |
| `ActualStart` / `ActualFinish` | `tasks.actual_start` / `actual_finish`                         | Optional date-only. Shown in the task drawer. Not cost actuals, not remaining duration.                                                                                                                                                                                                                                |
| `Duration`                     | Derived from dates                                             | We do not store duration separately. RemainingDuration / ActualDuration / ActualWork → unsupported.                                                                                                                                                                                                                    |
| `PercentComplete`              | `progress`                                                     | 0–100, rounded. `PhysicalPercentComplete` / `PercentWorkComplete` → unsupported if they differ.                                                                                                                                                                                                                        |
| `Milestone`                    | `tasks.milestone` **and** Gantt’s same-start-and-end heuristic | Stored flag wins for export.                                                                                                                                                                                                                                                                                           |
| `Manual` / `TaskMode`          | unsupported                                                    | PM-TU is date-driven, not MSP auto/manual scheduling.                                                                                                                                                                                                                                                                  |

### 4.3 Predecessors: FS / SS / FF / SF + lead/lag

| MSP `PredecessorLink/Type` | PM-TU |
| -------------------------- | ----- |
| 0 FF                       | `FF`  |
| 1 FS (default)             | `FS`  |
| 2 SF                       | `SF`  |
| 3 SS                       | `SS`  |

`LinkLag`: MSP stores **tenths of a minute**. Working-day lag ≈ `LinkLag / (minutes_per_day × 10)`. Default minutes/day = 480 (8h) → **÷ 4800**, rounded to whole days. If `LagFormat` / ISO duration (`PT16H`) is present, prefer that. Non-day remainder → unsupported `lag_fractional_day`.

Negative lag = lead. Existing UI already edits type + lag. Import writes `task_dependencies` after all tasks exist. Cycles are skipped and listed (`circular_link`); they never apply silently.

Cross-project predecessors (`PredecessorUID` not in file) → unsupported `external_predecessor`.

### 4.4 Resources and assignments

New tables (project-scoped, not directory users):

- `schedule_resources` — name, type (`work` \| `material` \| `cost`), `max_units`, `standard_rate` (the rate in force today), `cost_per_use`, `cost_code_id`
- `schedule_resource_rates` (1.7.0) — the resource's rate table: `effective_from` (null = from the start), `standard_rate`, `overtime_rate`
- `task_resource_assignments` — `resource_id`, `units` (1.0 = 100%), `work_hours`

| MSP                                                             | PM-TU                                                                 |
| --------------------------------------------------------------- | --------------------------------------------------------------------- |
| `Resource/Name`, `Type`, `MaxUnits`, `StandardRate`             | `schedule_resources`                                                  |
| `OvertimeRate`, `CostPerUse`, `Rates/Rate` (rate table A)       | `schedule_resource_rates`, `cost_per_use` (tables B–E unsupported)    |
| `Assignment` TaskUID + ResourceUID + Units                      | `task_resource_assignments`                                           |
| Resource calendar                                               | unsupported unless it matches a project calendar UID we imported      |
| Timephased work, overtime, actual work, remaining work, contour | unsupported                                                           |
| Material / cost resources                                       | Imported as type; overallocation heatmap uses **work** resources only |
| `OverAllocated`                                                 | Recomputed                                                            | Gantt heatmap: assignment units vs `max_units` per day. **Not levelling.** |

**Assignee:** if exactly one **work** resource name matches a project member or org user (case-insensitive), set `assignee_id`. Multiple matches or no match → leave unassigned and keep the schedule resource. Never invent users.

### 4.5 Costs

| MSP                       | PM-TU                                                                                           |
| ------------------------- | ----------------------------------------------------------------------------------------------- |
| `Cost` / `FixedCost`      | `tasks.cost_amount` (schedule figure, TTD assumed unless Project CurrencySymbol says otherwise) |
| Currency ≠ TTD            | Store the number; warning `cost_currency` with the symbol. No FX conversion.                    |
| Resource rate × units     | Cost loading (1.7.0): shown beside the budget, never written into it                            |
| Budget / cost codes / POs | **Never created from import**                                                                   |

MSPDI keeps money (`Cost`, `FixedCost`, `CostPerUse`) in hundredths of the currency unit; rates (`StandardRate`, `OvertimeRate`, `Rates/Rate`) are plain amounts per hour (`StandardRateFormat` 2) or per unit for materials (8). Before 1.7.0 the parser read `Cost` as plain currency, so tasks imported from Microsoft Project XML/MPP before then may hold a `cost_amount` 100× too large.

**Cost loading (1.7.0, `src/lib/schedule/cost-loading.ts`).** Work resources: assignment hours (stored `work_hours`, else duration × hours/day × units) spread evenly over the task's working days, each day × the standard rate in force that day. Materials and cost resources: units × rate, spread the same way. Cost per use once, on the first working day. A task's own `cost_amount` ("Fixed cost" in the drawer) counts only when no resource on it carries cost. Each amount rolls up to the resource's cost code, else the task's `cost_code_id`. Overtime rates are kept for MSP but not costed (the schedule plans no overtime hours).

Budget lines stay owned by the Budget page (original + forecast). Import must not write `budget_lines` or `cost_entries`. Export writes task `Cost` as the cost-loaded total (summaries roll up; tasks with no resource cost keep `cost_amount`), `FixedCost` from `cost_amount` on those tasks, assignment `Cost`, and each resource's rate in force today, overtime rate, cost per use and rate table A.

### 4.6 Calendars

New tables:

- `schedule_calendars` — `project_id`, `name`, `is_default`, `weekdays` (7 booleans, Sun–Sat)
- `schedule_calendar_exceptions` — date + working flag (holiday or extra working day)

| MSP                                            | PM-TU                                                                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Base calendar WeekDays                         | Project default calendar                                                                                         |
| Task `CalendarUID`                             | `tasks.calendar_id`                                                                                              |
| Exceptions                                     | Exception rows                                                                                                   |
| Working times (08:00–17:00)                    | **Ignored as times**; if DayWorking=1 we count a working _day_. Hours-per-day ≠ 8 → unsupported `working_hours`. |
| Recurring exceptions / Carnival floating dates | Only dated exceptions import; named floating holidays stay on the global TT helper if not in the file            |

CPM duration and slack use the **task calendar when set**, else the **project default calendar**, as working _days_. Gantt weekend shading still uses the project default. **FIDIC clocks stay calendar days** (`modules/contracts/calendar`) and must not be passed a schedule calendar.

Outlook/Google Scale “calendar” remains a different feature.

### 4.7 Baselines

| MSP                                | PM-TU                                                                                                                           |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `BaselineStart` / `BaselineFinish` | `tasks.baseline_start` / `baseline_due` **and** one named `schedule_baselines` row (`Imported baseline`) with those dates       |
| `Baseline1`…`Baseline10`           | unsupported `extra_baseline_n` (we have multiple named snapshots, but XML import takes the primary baseline only in this slice) |
| `BaselineCost` / `BaselineWork`    | unsupported                                                                                                                     |
| Save baseline in the app           | Unchanged; export uses the latest named snapshot if present, else per-task baseline dates, else current dates                   |

### 4.8 Custom fields

| MSP                                                                           | PM-TU                                                                     |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `ExtendedAttribute` FieldID + Value / FieldID lookup via `ExtendedAttributes` | `tasks.custom_fields` key/value (alias name if present, else `Field{id}`) |
| OutlineCode / Enterprise fields                                               | unsupported                                                               |
| Project custom fields already in PM-TU                                        | Unchanged; not overwritten by task import                                 |

Unknown FieldIDs still import as `Field{id}` rather than being dropped.

**Formula fields (1.22).** The project's `<ExtendedAttributes>` definitions
become task fields in `custom_field_defs` (`src/modules/schedule/import/msp-fields.ts`,
`src/modules/custom-fields/import.ts`):

| MSP definition                                   | PM-TU                                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| `FieldName` Text/Number/Cost/Date/Start/Finish/Flag/Duration n | field type text / number / cost / date / date / date / yes-no / number (working days) |
| `Alias`                                          | field name (else `Text1`…); task values are keyed by it                                   |
| `Formula`                                        | kept when pm-tu can work it out; `[Text1]`-style names become the alias                   |
| `CalculationType` 1 + `RollupType` 0/1/3/4/5     | summary tasks show max / min / sum / average / average                                    |
| Resource fields (`205…`), outline codes, count roll-ups | not imported (said in the import summary)                                          |

A formula with a function pm-tu does not have (DatePart, Nz, Rnd…) or an
unknown field comes in as a typed-in field with the file's values, and the
import summary says what to change. Project counts durations and ProjDateDiff
in minutes, pm-tu in working days: `/480` after them is dropped and the
summary says so. A field whose name matches an existing task field reuses
it. Values: cost in hundredths, dates as `YYYY-MM-DD`, flags `1`/`0`.
Formula values in the file are not stored (formulas are worked out on load).

Export writes `<ExtendedAttributes>` (Text1–10, Number1–5, Cost1–3, Date1–10,
Flag1–10 in order, with `Alias`, `Formula`, `CalculationType`, `RollupType`)
and each task's values, formula results included.

### 4.9 Constraints

MSP `ConstraintType` → `tasks.constraint_type` + `constraint_date`:

| #   | MSP                    | Code   | Date required |
| --- | ---------------------- | ------ | ------------- |
| 0   | As Soon As Possible    | `ASAP` | no            |
| 1   | As Late As Possible    | `ALAP` | no            |
| 2   | Must Start On          | `MSO`  | yes           |
| 3   | Must Finish On         | `MFO`  | yes           |
| 4   | Start No Earlier Than  | `SNET` | yes           |
| 5   | Start No Later Than    | `SNLT` | yes           |
| 6   | Finish No Earlier Than | `FNET` | yes           |
| 7   | Finish No Later Than   | `FNLT` | yes           |

`date_locked` stays for contractual time-bar tasks and is **not** set from constraints.

CPM (`computeCpm`): apply SNET/MSO (and FNET/MFO on finish) as clamps on early start/finish. ALAP copies late dates onto early after the backward pass. SNLT/FNLT clamp late dates. Missing date on a type that needs one → treat as ASAP. **Free float** is returned beside total slack (how far a task can slip without delaying any successor).

### 4.10 Notes

`Notes` → `description` if description is empty **or** the apply is a fresh imported task. If the user later edits description, export writes it back as `Notes`. HTML in MSP Notes is stripped to text; tags listed as `notes_markup` if present.

---

## 5. Unsupported — never silent

Every recognised but unmapped node increments a typed warning. The wizard groups them. Apply requires acknowledgement.

Always reported when present in the file:

- Encrypted / unreadable `.mpp` (convert failed — listed, not parsed). Sidecar missing still refused before parse.
- P6 remaining quirks (roles, UDF, expenses, `clndr_data` weekday bitmap, resource curves)
- Recurring tasks, inactive tasks, subprojects / inserted projects
- Deadlines (distinct from constraints), hyperlinks, attachments
- ActualWork / RemainingWork / Overtime (ActualStart / ActualFinish **are** mapped)
- Timephased / contour / earned-value method
- Splits from other formats (Microsoft Project XML splits are imported: see below)
- Resource overtime rates, availability windows, cost rate tables
- Cross-project links, ELINK
- Baseline2–10, BaselineCost, BaselineWork
- Task calendars that cannot be matched
- Fractional-day lag, non-8h working times, duration units other than days
- Priority 0–1000 (PM-TU uses low/medium/high/critical; no silent map)
- Physical % vs % complete mismatch
- Currency other than TTD
- Truncation past the task cap (50,000 by default; listed as unsupported `truncated`, never a silent drop)

CSV/XLSX files list every missing optional column (WBS, predecessors, %, resource, constraint) plus calendars and baselines, which those files do not carry. Headers can be remapped on the Mapping step.

Unknown XML tags under `Task` / `Resource` / `Assignment` / `Calendar` are counted as `unknown_tag:{Name}`.

---

## 6. Export XML

`GET` or server action: download `{project-code}-schedule.xml`. The Export button opens a **confirmation** listing “stays in PM-TU”, then downloads.

Writes:

- Project name, title, calendar UID 1
- Tasks in WBS/tree order with **stable UID** (`import_uid` when unique), OutlineLevel, OutlineNumber (`wbs_code` or computed), Name, Start, Finish, ActualStart/Finish, PercentComplete, Summary, Milestone, ConstraintType/Date, Notes, CalendarUID, Cost, BaselineStart/Finish, PredecessorLink
- Resources and Assignments
- Calendars (project default + extras)

Does not write PM-TU-only fields (ball-in-court, contract clause, FIDIC time-bar, procurement packages, comments, checklist) — listed on the export confirmation as “stays in PM-TU”. Native `.mpp` write is **not** offered: MPXJ 16.11 writers are MSPDI/MPX/XER/JSON/… — no `MPPWriter`.

Permissions (code SoT — Admin → Roles → Schedule module):

| Key | Grants |
|-----|--------|
| `schedule.import` | Preview, remap, validation report, apply (append/match/replace), selective diff apply, undo, create-from-import (also needs `projects.create`), Scale queue/apply |
| `schedule.export` | MSPDI Export XML |
| `schedule.manage` | Calendars / resources editors (not import/export) |
| `schedule.view` | View Gantt + last-import state (not sufficient to export) |

Defaults: Admin (all); Project Manager (`import` + `export` + `manage`); Viewer (`export` only). Multi-role OR applies. Scale no longer uses `projects.edit` for schedule import.

---

## 7. Schema changes (additive only)

### 7.1 `tasks` new columns

`wbs_code` text, `outline_level` int, `constraint_type` text, `constraint_date` date, `calendar_id` text, `cost_amount` float, `milestone` bool, `actual_start` date, `actual_finish` date.

Children:

- `task_resource_assignments` (`resource_id`, `units`, `work_hours`)
- `task_custom_field_values` kv (`field_key`, `value`) — same pattern as project custom fields

Existing `parent_id`, `dependencies`, `progress`, `baseline_*`, `description` unchanged.

### 7.2 New entities

- `schedule_resources` (project-scoped)
- `schedule_calendars` + `schedule_calendar_exceptions`

`schedule_baselines` unchanged (start/end snapshots). XML import **adds** a snapshot; it does not rewrite old ones.

### 7.3 Persistence

`src/lib/persistence/boot.ts` must import the new stores so hydration registers them. `extra` jsonb remains the safety net if code ships a field before its column.

---

## 8. UI

- **Task drawer:** WBS, constraint + date, calendar, resources (units), cost, **actual start/finish**. Predecessors stay as they are (FS/SS/FF/SF + lag).
- **Task table:** WBS column (stored or computed); constraint abbreviation.
- **Gantt:** stored WBS label; Import / Export on the toolbar; weekend shading from project calendar when set; hover shows **total slack + free float**; **overallocation heatmap** vs max units (not levelling).
- **Schedule import wizard** (dialog): **CSV remap** + preview tree + per-task CPM deltas + unsupported list + **mode** (append / match / replace) + acknowledge + apply. Export XML asks for confirmation first.
- **`/projects/new`:** Import schedule control (not a new nav item).
- **Scale import tab:** same parsers; copy explains XML not MPP.

Square edges, shared AppShell, no new nav chrome.

---

## 9. Limitations (honest)

1. **Native MPP via sidecar.** `.mpp` → `vendor/mpxj-convert.jar` → MSPDI XML → same wizard. Needs Homebrew OpenJDK on this Mac and the pinned jar. Encrypted or unreadable MPP is an error, not a silent drop.
2. **Date-only.** No remaining duration engine. Split tasks (1.19) come in from Microsoft Project XML: a stretch inside a task where no assignment has any hours in `<TimephasedData>` becomes a pause; export writes each pause back as a zero-work record.
3. **Lag in whole days.** Hour lags round and are reported.
4. **One assignee user** plus many schedule resources. Workload levelling is not built.
5. **Task cost ≠ budget.** Import will not touch POs, cost codes, or forecasts.
6. **Calendars** are working _days_ for **CPM only**. FIDIC clocks stay calendar days. No hour-by-hour shifts. `clndr_data` weekday bitmaps in XER are listed, not parsed.
7. **One XML baseline** on import. Extra MSP baselines are listed, not applied.
8. **Append is default** (Match once the project has imported tasks, 1.49.0). Match updates by task ID, then WBS. Replace is explicit (`REPLACE` + named baseline). **All modes** snapshot JSON to `file_objects` before mutate. Duplicate appends still duplicate.
9. **Task cap** (50,000 by default, `PM_TU_IMPORT_MAX_TASKS`) — truncation listed as unsupported.
10. **P6 XER/XML subset.** Activity/WBS/relationships/calendars/resources round-trip a small fixture; remaining quirks listed.
11. **No silent field maps** for priority, physical %, overtime, or currency.
12. **Live data:** never wipe `.data`. Schema migrates in place. Demo seed still skips when live rows exist.

---

## 10. Coordination and rollout

- **MSP/XML worker `bc-5b70d714`:** not reachable from this run (no matching cloud agent). This plan plus XML parser, export, wizard, and schema/UI gaps are implemented together so the mapping and the code cannot drift.
- **No git.** Local `~/Projects/pm-tu` only.
- **Lock:** exclusive `:3000` rebuild via `internal/pm-tu-server-lock.md`; `npm run db:backup` before restart; `npm run prod:restart`.
- **QA:** `d3serv@outlook.com` / `Password1` / MFA `123456`. Screenshots `media/msp-import-all.png` and `media/projects-new-import.png`. Working note `internal/pm-tu-msp-import-all.md`.

### Implementation order

1. This document (done).
2. Additive schema + stores + drawer/table/Gantt fields (app can hold imported data).
3. XML parse/export + wizard wired to Scale and Schedule.
4. Tests (fixtures with hierarchy, all four link types, lag, calendar, resource, baseline, constraint, plus an unsupported tag).
5. Locked rebuild, browser QA, screenshot.

MPXJ sidecar landed 26/11/2026: JRE + pinned jar, fixture convert QA, then `mpp-sidecar.ts` `ready`. It emits this same XML and reuses the wizard — never a second task mapper. Screenshot `media/mpp-sidecar.png`.

Eight ranked consider items landed 26/11/2026: screenshot `media/interop-eight.png`; working note `internal/pm-tu-interop-eight.md`. Native `.mpp` **write** is not in this slice (no MPXJ `MPPWriter` in the pinned jar).
