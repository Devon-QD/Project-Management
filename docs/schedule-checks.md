# Schedule checks (1.50.0)

The 14-point check that owners and planners run on every schedule submission
and update (after the DCMA 14-point assessment), and a review of what each
update changed.

- **Gantt → Check schedule**: the checks on the schedule as it stands now
  (`scheduleCheckAction`, read-only, anyone who can view the schedule).
- **Every import** (Append, Match, Replace, selected Match): the schedule is
  read before and after the import; the comparison and the checks on the
  result are stored on the batch (`schedule_import_batches.update_review`,
  JSON `UpdateReview`) and shown in **Import history**. The wizard's notice
  after an import gives the one-line result. A failure in the checks never
  fails the import; the review is left out instead.

Code: `src/modules/schedule/quality/` — `types.ts` (labels, client-safe),
`checks.ts` and `review.ts` (pure), `snapshot.ts` (reads the stores, runs the
critical path test), `import-review.ts` (what imports call), `actions.ts`,
`check-list.tsx`, `schedule-check-dialog.tsx`, `update-review-panel.tsx`.

## What is counted

- **Tasks**: live tasks that take part in the critical path (not deleted,
  cancelled, N/A or inactive). **Summaries are left out of the counts**; a
  summary's links count for the tasks under it (Project applies them so).
- **Unfinished**: no actual finish, under 100 % and not marked done. Most
  checks look at unfinished tasks only, as the assessment does.
- **Float and critical**: the project's critical path (the one the Gantt
  shows: each task on its own calendar, 1.32.0). Float is in working days.
- **Status date**: the project's status date; for an import, the update's
  data date when the file has one; otherwise today (the check says which).
- **Baseline**: "Baseline" (slot 0), else the newest saved baseline. Checks
  11, 13 and 14 need one and say "Save a baseline" without.

## The 14 checks

| # | Check | Counts | Target |
|---|-------|--------|--------|
| 1 | Missing logic | Unfinished tasks without a predecessor or a successor (the project's start and finish milestones may miss one side) | ≤ 5% |
| 2 | Leads | Links into unfinished tasks with a negative lag | none |
| 3 | Lags | Links into unfinished tasks with a positive lag | ≤ 5% |
| 4 | Link types | Share of finish-to-start links into unfinished tasks | ≥ 90% |
| 5 | Hard constraints | Unfinished tasks with Must start on, Must finish on, Start no later than or Finish no later than | ≤ 5% |
| 6 | High float | Unfinished tasks with more than 44 working days of total float | ≤ 5% |
| 7 | Negative float | Unfinished tasks with negative total float | none |
| 8 | Long tasks | Unfinished tasks (not milestones) longer than 44 working days | ≤ 5% |
| 9 | Invalid dates | Tasks not started with a planned start before the status date, unfinished with a planned finish before it, or with actual dates after it | none |
| 10 | Resources | Unfinished tasks with a duration and no resources; N/A when no resource is assigned anywhere in the project | none |
| 11 | Missed tasks | Of the tasks the baseline had finishing by the status date, those finished late or not finished | ≤ 5% |
| 12 | Critical path test | 100 working days added to the first unfinished critical task: the task(s) that end the project must move at least 90 calendar days | pass |
| 13 | CPLI | (working days to the forecast finish + working days from it to the baseline finish) ÷ working days to the forecast finish, on the project calendar | ≥ 0.95 |
| 14 | BEI | Finished tasks with a baseline finish ÷ tasks the baseline had finishing by the status date | ≥ 0.95 |

Each check lists its tasks worst first (50 in the dialog, 10 in a stored
review) with the reason ("No successor", "62 working days of float",
"Must finish on 1 Feb 2027"); the dialog's task names select the task on the
Gantt.

**Critical path test (12).** A second critical path run with the delay; the
finish is measured on the tasks that ended the project before, so a task
overtaking a finish pinned by a hard constraint does not count as a pass.
90% allows for a calendar change on the way losing a weekend: a delay in
working days always spans at least as many calendar days.

## Update review

Tasks pair by id (Append and Match keep ids), then by the file's task ID,
then by WBS and name (Replace makes new tasks). Stored per update:

- forecast finish before and after, status dates, critical task counts;
- tasks that joined or left the critical path (unfinished);
- unfinished tasks that lost 5 or more working days of float;
- **actual dates already recorded that changed or were cleared** (red flag);
- progress that went backwards;
- unfinished tasks whose duration changed;
- links added, removed or changed (type or lag), constraints added, removed
  or changed;
- the 14 checks before (status and figure) and after (with task lists).

Lists keep 15 items each; counts stay exact. A review is 10–20 KB.
Import history loads one only when its row is opened (`importReviewAction`).

## Cost

Measured with vitest on synthetic chains (Node on the host):

| Tasks | Critical path run | Critical path test | 14 checks | Review (both checks) |
|------:|------------------:|-------------------:|----------:|---------------------:|
| 5,000 | 24 ms | 243 ms | 16 ms | 49 ms |
| 25,000 | 52 ms | 103 ms | 89 ms | 290 ms |

An import reads the schedule twice (before and after), so a 5,000-task
update spends about half a second more. The test chains span decades, so the
critical path test (which walks the calendar to the finish) costs more there
than on a real programme.
