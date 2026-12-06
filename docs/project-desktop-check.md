# Checking an export in Microsoft Project desktop

Since 1.34, every Microsoft Project XML export is checked automatically before it downloads.
The check covers Microsoft's schema and the rules that make Project refuse or change a file:
outline gaps, links to missing tasks, links between a summary and its own subtask, circular links,
dates outside 1984–2149, and calendars that are missing or can't be used by tasks.
The export screen shows the result.

That check can't prove what Project itself does with the file. This page is the one step that
needs a Windows PC with Project desktop (Project Professional or Standard 2016 or later, or the
desktop app from Project Plan 3 or 5). It takes about five minutes per file.

## What to check

1. **Exports from the app.** Export Orion and one real construction project from the
   Schedule page: Export › MS Project / P6 file… › Download XML. Note what the
   "Checked for Microsoft Project" box under the toolbar says.
2. **The sample exports** in `fixtures/schedule/project-check/`:
   - `tt-programme.xml`: a small construction programme with lags (FS+1d, SS+3d, FS+5d).
   - `house-building.xml`: a 20-task house build with summaries and resources.
   - `mixed-calendars.xml`: the programme with 5-day, 6-day crew and 7-day pours calendars and a
     Good Friday holiday. This is the file that shows whether task calendars arrive.
   - `task-links-2019.xml`: every link type, with assignments.

## In Project, for each file

1. **Open it.** File › Open › Browse, set the file type to *XML Format (\*.xml)* and pick the
   file. If Project asks how to import it, choose *As a new project*.
   **Write down or screenshot any message Project shows while opening**, word for word.
   A clean file opens with no message at all.
2. **Load the macro (once).** Press Alt+F11, then File › Import File… and pick
   `scripts/project-check/EdgeProjectsCheck.bas`. Close the Visual Basic window.
   If Project blocks macros, use File › Options › Trust Center › Trust Center Settings ›
   Macro Settings, allow macros for now, and set it back afterwards.
3. **Run it.** Press Alt+F8, pick *EdgeProjectsCheck* and click Run. It writes
   `<project name>.project-check.tsv` to your Documents folder and tells you how many tasks it
   saw and how many Project finds critical. It changes nothing in the project.
4. **Look at two things by eye** (one minute):
   - Project › Change Working Time: the calendar list should show every calendar from the
     app (for `mixed-calendars.xml`: 5-day, 6-day crew, 7-day pours). The project's
     calendar is the one named under Project › Project Information › Calendar.
   - Double-click a "Pour …" task in `mixed-calendars.xml` › Advanced › Calendar should say
     *7-day pours*.

Send back the `.tsv` files, the exports you opened, and any messages or screenshots.

## Reading the result

```bash
node scripts/project-check/compare.mjs export.xml export.project-check.tsv
```

The script needs only Node. It prints:

- **What Project read differently from the file**: tasks missing or added, and names, outline,
  summary, milestone, manual mode, calendars, links and lags, constraints, deadlines and
  baselines that don't match. It also covers dates on manually scheduled tasks and summaries,
  which Project keeps as written. Each line here is an export bug to fix.
- **Automatic tasks Project schedules differently**: start, finish and duration of automatically
  scheduled tasks after Project recalculated them. Differences here are scheduling
  differences (calendars, lags, constraints), not file problems.
- The number of tasks Project finds critical. Compare it with the Gantt's critical count for
  the same project (1.32.0 changed the app's critical path to follow each task's calendar).

`--json` gives the same report as JSON. The exit code is 0 when nothing differs.

Each difference found is fixed in the exporter. The sample exports are then written again
(`UPDATE_PROJECT_CHECK=1` with `roundtrip.test.ts`), and the checked files stay as fixtures.

## What the automatic check can't see

- Messages Project shows on open for reasons not in its documented rules.
- How Project schedules automatic tasks: calendars, lags and constraints are written as the
  app holds them, but only Project's own calculation shows whether it gets the same dates.
- Project's display of things the app has no field for (bar styles, views, tables).
