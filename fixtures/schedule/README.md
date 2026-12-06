# Schedule import fixtures

| File | Source | Use |
|------|--------|-----|
| `mpp9task.mpp` | [MPXJ junit `mpp9task.mpp`](https://github.com/joniles/mpxj/blob/v16.11.0/junit/data/mpp9task.mpp) | QA `java -jar vendor/mpxj-convert.jar --in … --out …` then the existing XML wizard |
| `sample.mpx` | [MPXJ junit `legacy/sample.mpx`](https://github.com/joniles/mpxj/blob/v16.11.0/junit/data/legacy/sample.mpx) | Same convert path for Microsoft Project Exchange (`.mpx`) |

Both are LGPL-2.1, same as MPXJ. Import never invents a second task mapper: convert → MSPDI → `parseMspProject`.

**P6 note:** `.xer` / cheap P6 XML stay on Node parsers (`p6-xer.ts` / `p6-xml.ts`) so import works without JRE. MPXJ convert is for formats Node rejects (MPP, MPX, MPT, Asta `.pp`, Phoenix `.ppx`, GanttProject `.gan`, Planner `.planner`).

**Export:** MSPDI from Node; optional XER via `java -jar … --in plan.xml --out plan.xer --format xer`. Native `.mpp` write is unavailable (no `MPPWriter` in MPXJ 16.11).

## Project desktop check (1.34)

`project-check/*.xml` are today's exports of four samples (`roundtrip.test.ts`, "Project desktop check files"), kept for opening in Microsoft Project desktop with `scripts/project-check/EdgeProjectsCheck.bas`; see `docs/project-desktop-check.md`. After an exporter change, write them again with `UPDATE_PROJECT_CHECK=1`.
