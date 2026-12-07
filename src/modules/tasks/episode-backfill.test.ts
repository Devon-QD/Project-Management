import { describe, expect, it } from "vitest";

import { DEMO_ORG_ID } from "@/lib/permissions";
import { createProjectFromWizard } from "@/modules/projects/store";
import { backfillRiskEpisodes } from "@/modules/tasks/episode-backfill";
import {
  addStatusUpdate,
  createTask,
  getOpenEpisode,
  listStatusUpdates,
  updateTask,
} from "@/modules/tasks/store";

const actor = { id: "u-bf", name: "Back Filler" };

describe("backfillRiskEpisodes (1.46.0 boot)", () => {
  it("opens one episode per at-risk or Blocked task, keeping its current run of pulses", () => {
    const { project } = createProjectFromWizard({
      org_id: DEMO_ORG_ID,
      name: "Backfill",
      creator: actor,
    });
    const make = (title: string) =>
      createTask({
        org_id: DEMO_ORG_ID,
        project_id: project.id,
        title,
        start_date: "2026-11-01",
        end_date: "2026-12-30",
      });
    const pulsed = make("Pulsed");
    const old = addStatusUpdate({ task: pulsed, pulse: "at_risk", summary: "Earlier scare", author: actor, created_at: "2026-10-01T15:00:00.000Z" });
    addStatusUpdate({ task: pulsed, pulse: "on_track", summary: "Fine again", author: actor, created_at: "2026-10-05T15:00:00.000Z" });
    const first = addStatusUpdate({ task: pulsed, pulse: "at_risk", summary: "Steel late", author: actor, created_at: "2026-11-20T15:00:00.000Z" });
    const second = addStatusUpdate({ task: pulsed, pulse: "blocked", summary: "Crane down", author: actor, created_at: "2026-11-25T15:00:00.000Z" });
    updateTask(pulsed.id, { at_risk: true });

    const flagged = make("Flagged by a late delivery");
    updateTask(flagged.id, { at_risk: true });

    const calm = make("Calm");
    const finished = make("Finished");
    updateTask(finished.id, { at_risk: true, status: "done", progress: 100 });

    const res = backfillRiskEpisodes({ force: true, today: "2026-12-07" });
    expect(res.opened).toBe(2);

    const ep = getOpenEpisode(pulsed.id)!;
    expect(ep).toMatchObject({ level: "blocked", since: "2026-11-20", target: null, source: "backfill" });
    expect([first.episode_id, second.episode_id]).toEqual([ep.id, ep.id]);
    expect([first.entry_kind, second.entry_kind]).toEqual(["open", "level"]);
    expect(old.episode_id ?? null).toBeNull();

    const ep2 = getOpenEpisode(flagged.id)!;
    expect(ep2).toMatchObject({ level: "at_risk", since: "2026-12-07", source: "backfill" });
    expect(listStatusUpdates(flagged.id)[0]).toMatchObject({ episode_id: ep2.id, entry_kind: "open", author_name: "EdgeProjects" });

    expect(getOpenEpisode(calm.id)).toBeNull();
    expect(getOpenEpisode(finished.id)).toBeNull();

    // Again (another worker, the next boot): nothing new.
    expect(backfillRiskEpisodes({ force: true, today: "2026-12-07" }).opened).toBe(0);
    expect(backfillRiskEpisodes().opened).toBe(0);
  });
});
