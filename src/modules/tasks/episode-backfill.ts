import { createHash } from "node:crypto";

import { isSeeded, markSeeded, touch } from "@/lib/persistence/state";
import { astDay, type EpisodeEntryKind, type EpisodeLevel } from "@/modules/tasks/episodes";
import {
  addStatusUpdate,
  getOpenEpisode,
  listAllTasks,
  listStatusEvents,
  listStatusUpdates,
  openEpisode,
  type Task,
} from "@/modules/tasks/store";

const BACKFILL_FLAG = "backfill.task_risk_episodes";

/** Same id on every worker, so two workers booting at once write one row. */
function fixedId(kind: string, taskId: string): string {
  const h = createHash("sha1").update(`${kind}:${taskId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

const FINISHED = new Set(["done", "cancelled", "na"]);

/**
 * 1.46.0 boot backfill: a task already at risk (flag) or Blocked (status)
 * gets an open episode, so the task panel shows it, asks for a
 * back-on-track date and the report lists it. Its current run of At risk /
 * Blocked pulses becomes the episode's history; "since" is the first of
 * them (or the day it went Blocked). Runs once per install.
 */
export function backfillRiskEpisodes(opts?: {
  force?: boolean;
  today?: string;
}): { opened: number } {
  if (!opts?.force && isSeeded(BACKFILL_FLAG)) return { opened: 0 };
  const today = opts?.today ?? astDay(new Date());
  let opened = 0;
  let pulsesTouched = false;
  for (const task of listAllTasks()) {
    if (FINISHED.has(task.status)) continue;
    if (task.at_risk !== true && task.status !== "blocked") continue;
    if (getOpenEpisode(task.id)) continue;
    opened += backfillOne(task, today, () => (pulsesTouched = true));
  }
  if (pulsesTouched) touch("task_status_updates");
  markSeeded(BACKFILL_FLAG);
  return { opened };
}

function backfillOne(task: Task, today: string, touched: () => void): number {
  // Newest first: the leading At risk / Blocked pulses are the current run.
  const pulses = listStatusUpdates(task.id);
  const run = [];
  for (const u of pulses) {
    if (u.pulse === "on_track" || u.episode_id) break;
    run.push(u);
  }
  run.reverse();
  const toBlocked = listStatusEvents(task.id)
    .filter((e) => e.to_status === "blocked")
    .at(-1);
  const level: EpisodeLevel =
    task.status === "blocked" ? "blocked" : run.at(-1)?.pulse === "blocked" ? "blocked" : "at_risk";
  const starts = [
    run[0] ? astDay(run[0].created_at) : null,
    task.status === "blocked" && toBlocked ? astDay(toBlocked.changed_at) : null,
  ].filter((d): d is string => Boolean(d));
  const since = starts.length ? starts.sort()[0]! : today;
  const ep = openEpisode({
    id: fixedId("episode", task.id),
    task,
    level,
    since: since > today ? today : since,
    target: null,
    source: "backfill",
    actor: null,
    prior_status: task.status === "blocked" ? (toBlocked?.from_status ?? null) : task.status,
  });
  if (run.length) {
    let prev: string | null = null;
    run.forEach((u, i) => {
      const kind: EpisodeEntryKind = i === 0 ? "open" : u.pulse !== prev ? "level" : "note";
      u.episode_id = ep.id;
      u.target_date = null;
      u.entry_kind = kind;
      prev = u.pulse;
    });
    touched();
  } else {
    addStatusUpdate({
      id: fixedId("episode-entry", task.id),
      task,
      pulse: level,
      summary:
        task.status === "blocked"
          ? "Blocked before episodes existed: add a note and a back-on-track date."
          : "At risk before episodes existed (a late delivery or an earlier flag): add a note and a back-on-track date.",
      author: { id: "system", name: "EdgeProjects" },
      episode: { id: ep.id, target: null, kind: "open" },
    });
  }
  return 1;
}
