import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { createProjectFromWizard, type Project } from "@/modules/projects/store";
import { episodeSnaps } from "@/modules/reports/feature-snaps";
import { sha256Digest } from "@/modules/schedule/pmtu/checksum";
import { packPmtuSchedule } from "@/modules/schedule/pmtu/pack";
import { restorePmtuPackage } from "@/modules/schedule/pmtu/restore";
import { encodeJsonForPack, unpackPmtu } from "@/modules/schedule/pmtu/unpack";
import { zipEntries } from "@/modules/schedule/pmtu/zip-safe";
import { episodeEntries, type TaskRiskEpisode } from "@/modules/tasks/episodes";
import {
  addStatusUpdate,
  createTask,
  listProjectEpisodes,
  listStatusUpdates,
  listTasks,
  openEpisode,
  patchEpisode,
  updateTask,
  type TaskStatusUpdate,
} from "@/modules/tasks/store";

const KEVIN = { id: "00000000-0000-4000-8000-000000000102", name: "Kevin Ramdial" };
const ANYA = { id: "00000000-0000-4000-8000-000000000101", name: "Anya Admin" };
const GONE = { id: "gone-user", name: "Former Staff" };

/** A project with an open At risk episode (moved target, notes) and a closed Blocked one. */
function seedEpisodes() {
  const { project } = createProjectFromWizard({
    org_id: DEMO_ORG_ID,
    name: `PMTU episodes ${Date.now()}`,
    creator: KEVIN,
  });
  const slab = createTask({
    org_id: project.org_id,
    project_id: project.id,
    title: "Pour slab",
    status: "in_progress",
    start_date: "2026-05-04",
    end_date: "2026-05-08",
  });
  const formwork = createTask({
    org_id: project.org_id,
    project_id: project.id,
    title: "Formwork",
    status: "in_progress",
    start_date: "2026-04-20",
    end_date: "2026-05-01",
  });

  // A pulse from before episodes: stays a plain pulse.
  addStatusUpdate({
    task: slab,
    pulse: "at_risk",
    summary: "Weather watch",
    author: KEVIN,
    created_at: "2026-04-10T09:00:00.000Z",
  });

  // Open: At risk since 1 May, target moved from 20 to 25 May.
  const open = openEpisode({
    task: slab,
    level: "at_risk",
    since: "2026-05-01",
    target: "2026-05-20",
    source: "health",
    actor: KEVIN,
    opened_at: "2026-05-01T10:00:00.000Z",
  });
  addStatusUpdate({
    task: slab,
    pulse: "at_risk",
    summary: "Pump booking not confirmed",
    author: KEVIN,
    created_at: "2026-05-01T10:00:00.000Z",
    episode: { id: open.id, target: "2026-05-20", kind: "open" },
  });
  addStatusUpdate({
    task: slab,
    pulse: "at_risk",
    summary: "Supplier says Friday",
    author: ANYA,
    created_at: "2026-05-03T09:00:00.000Z",
    episode: { id: open.id, target: "2026-05-20", kind: "note" },
  });
  addStatusUpdate({
    task: slab,
    pulse: "at_risk",
    summary: "Pump moved to next week",
    author: KEVIN,
    created_at: "2026-05-05T09:00:00.000Z",
    episode: { id: open.id, target: "2026-05-25", kind: "target" },
  });
  patchEpisode(open.id, {
    target: "2026-05-25",
    target_moves: 1,
    heads_up_on: "2026-05-19",
    reminded_on: "2026-05-04",
    reminder_count: 2,
  });
  updateTask(slab.id, { at_risk: true });

  // Closed: At risk, then Blocked, then back on track.
  const closed = openEpisode({
    task: formwork,
    level: "at_risk",
    since: "2026-04-20",
    target: "2026-04-28",
    source: "status",
    actor: GONE,
    prior_status: "todo",
    opened_at: "2026-04-21T08:00:00.000Z",
  });
  addStatusUpdate({
    task: formwork,
    pulse: "at_risk",
    summary: "Rain delay",
    author: GONE,
    created_at: "2026-04-21T08:00:00.000Z",
    episode: { id: closed.id, target: "2026-04-28", kind: "open" },
  });
  addStatusUpdate({
    task: formwork,
    pulse: "blocked",
    summary: "Status set to Blocked.",
    author: GONE,
    created_at: "2026-04-22T08:00:00.000Z",
    episode: { id: closed.id, target: "2026-04-28", kind: "level" },
  });
  addStatusUpdate({
    task: formwork,
    pulse: "on_track",
    summary: "Back on site",
    author: KEVIN,
    created_at: "2026-04-27T15:00:00.000Z",
    episode: { id: closed.id, target: "2026-04-28", kind: "close" },
  });
  patchEpisode(closed.id, {
    level: "blocked",
    closed_on: "2026-04-27",
    closed_at: "2026-04-27T15:00:00.000Z",
    closed_by: KEVIN.id,
    closed_by_name: KEVIN.name,
    close_reason: "on_track",
  });
  return project;
}

/** An episode without its ids; someone not in the organisation has no user. */
function episodeShape(e: TaskRiskEpisode) {
  const { id: _id, org_id: _org, project_id: _project, task_id: _task, ...rest } = e;
  return {
    ...rest,
    opened_by: rest.opened_by === GONE.id ? null : rest.opened_by,
    closed_by: rest.closed_by === GONE.id ? null : rest.closed_by,
  };
}

function entryShape(u: TaskStatusUpdate) {
  return {
    pulse: u.pulse,
    summary: u.summary,
    author_id: u.author_id === GONE.id ? "" : u.author_id,
    author_name: u.author_name,
    created_at: u.created_at,
    target_date: u.target_date ?? null,
    entry_kind: u.entry_kind ?? null,
  };
}

/** Each episode (by its task's title) with its entries, oldest first. */
function timelines(project: Project) {
  const tasks = listTasks(project.id);
  const titles = new Map(tasks.map((t) => [t.id, t.title]));
  return listProjectEpisodes(project.id).map((e) => ({
    task: titles.get(e.task_id),
    episode: episodeShape(e),
    entries: episodeEntries(listStatusUpdates(e.task_id), e.id).map(entryShape),
  }));
}

function reportRows(project: Project) {
  return episodeSnaps(
    project.id,
    listTasks(project.id),
    { from: "2026-04-01", to: "2026-05-31" },
    "2026-05-31"
  ).map(({ episodeId: _e, taskId: _t, ...rest }) => rest);
}

/** The package with one JSON file rewritten, as an older app would have written it. */
function rewritePackage(
  bytes: Uint8Array,
  path: string,
  edit: (json: Record<string, unknown>) => unknown,
  appVersion: string
) {
  const unpacked = unpackPmtu(bytes);
  const files: Record<string, Uint8Array> = {};
  for (const [k, v] of unpacked.files) if (k !== "manifest.json") files[k] = v;
  const json = JSON.parse(new TextDecoder().decode(files[path]!)) as Record<string, unknown>;
  files[path] = encodeJsonForPack(edit(json));
  const manifest = {
    ...unpacked.manifest,
    appVersion,
    checksums: { ...unpacked.manifest.checksums, [path]: sha256Digest(files[path]!) },
  };
  return zipEntries({ "manifest.json": encodeJsonForPack(manifest), ...files });
}

function restore(archive: Uint8Array) {
  return restorePmtuPackage({
    archive,
    org_id: DEMO_ORG_ID,
    actor: { id: "restorer", name: "Rita" },
    mode: "create",
  });
}

describe("pmtu At risk / Blocked episodes", () => {
  it("keeps open and closed episodes with their targets, notes and people by name", () => {
    const project = seedEpisodes();
    const before = timelines(project);
    expect(before).toHaveLength(2);

    const packed = packPmtuSchedule(project);
    const text = new TextDecoder().decode(
      unpackPmtu(packed.bytes).files.get("schedule/activity.json")!
    );
    expect(text).toContain("riskEpisodes");
    expect(text).not.toContain(KEVIN.id);
    expect(text).not.toContain(ANYA.id);
    expect(text).not.toContain(GONE.id);

    const restored = restore(packed.bytes);
    expect(restored.riskEpisodes).toBe(2);
    expect(restored.statusUpdates).toBe(7);

    const after = timelines(restored.project);
    expect(after).toEqual(before);
    expect(after.map((t) => [t.task, t.episode.closed_on, t.entries.length])).toEqual([
      ["Formwork", "2026-04-27", 3],
      ["Pour slab", null, 3],
    ]);
    // Opened by someone not in this organisation: their name, no user.
    expect(after[0]!.episode).toMatchObject({ opened_by: null, opened_by_name: "Former Staff" });
    expect(after[1]!.episode).toMatchObject({
      level: "at_risk",
      target: "2026-05-25",
      target_moves: 1,
      opened_by: KEVIN.id,
      reminded_on: "2026-05-04",
      reminder_count: 2,
    });

    // Entries point at the restored episodes, never the package's ids.
    const newEpisodes = new Set(listProjectEpisodes(restored.project.id).map((e) => e.id));
    const oldEpisodes = new Set(listProjectEpisodes(project.id).map((e) => e.id));
    const pulses = listTasks(restored.project.id).flatMap((t) => listStatusUpdates(t.id));
    const linked = pulses.filter((u) => u.episode_id);
    expect(linked).toHaveLength(6);
    for (const u of linked) {
      expect(newEpisodes.has(u.episode_id!)).toBe(true);
      expect(oldEpisodes.has(u.episode_id!)).toBe(false);
    }
    // The pulse from before episodes stays a plain pulse.
    expect(pulses.find((u) => u.summary === "Weather watch")?.episode_id ?? null).toBeNull();

    // The report's "At risk and blocked this period" table comes out the same.
    const rows = reportRows(restored.project);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(reportRows(project));
  });

  it("restores packages from before episodes (no riskEpisodes, plain pulses)", () => {
    const project = seedEpisodes();
    const packed = packPmtuSchedule(project);
    const old = rewritePackage(
      packed.bytes,
      "schedule/activity.json",
      (activity) => {
        const { riskEpisodes: _dropped, ...rest } = activity;
        return {
          ...rest,
          statusUpdates: (rest.statusUpdates as Record<string, unknown>[]).map(
            ({ episode_id: _e, target_date: _t, entry_kind: _k, ...u }) => u
          ),
        };
      },
      "1.45.2"
    );
    const restored = restore(old);
    expect(restored.riskEpisodes).toBe(0);
    expect(restored.statusUpdates).toBe(7);
    expect(restored.created).toBe(2);
    expect(listProjectEpisodes(restored.project.id)).toEqual([]);
    const pulses = listTasks(restored.project.id).flatMap((t) => listStatusUpdates(t.id));
    expect(pulses).toHaveLength(7);
    expect(pulses.every((u) => u.episode_id == null && u.entry_kind == null)).toBe(true);
    expect(listTasks(restored.project.id).find((t) => t.title === "Pour slab")?.at_risk).toBe(true);
  });

  it("restores an entry whose episode is missing from the package as a plain pulse", () => {
    const project = seedEpisodes();
    const packed = packPmtuSchedule(project);
    const partial = rewritePackage(
      packed.bytes,
      "schedule/activity.json",
      (activity) => ({ ...activity, riskEpisodes: [] }),
      "1.46.0"
    );
    const restored = restore(partial);
    expect(restored.riskEpisodes).toBe(0);
    expect(restored.statusUpdates).toBe(7);
    const pulses = listTasks(restored.project.id).flatMap((t) => listStatusUpdates(t.id));
    expect(pulses.every((u) => u.episode_id == null)).toBe(true);
  });
});
