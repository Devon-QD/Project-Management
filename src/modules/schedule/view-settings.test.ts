import { describe, expect, it } from "vitest";

import { isoToDay } from "@/modules/schedule/gantt-model";
import {
  DEFAULT_GANTT_COLUMNS,
  DEFAULT_VIEW_SETTINGS,
  GANTT_COLUMNS,
  defaultViewSettings,
  normalizeColumns,
  parseViewSettings,
  remapResourceFilter,
  sameViewSettings,
  settingsForSave,
  tableColumnsLayout,
  viewSettingsSchema,
  windowLabel,
  windowedRange,
} from "@/modules/schedule/view-settings";

describe("view settings schema", () => {
  it("defaults match the Gantt's own defaults", () => {
    expect(defaultViewSettings()).toEqual({
      filter: null,
      horizon: "full",
      zoom: "week",
      columns: [...DEFAULT_GANTT_COLUMNS],
      window: { from: null, to: null },
      baseline: true,
      critical: true,
      deps: true,
      links: "all",
      trace: "both",
      linkStyle: "standard",
      load: true,
      fields: [],
      fieldFilter: null,
      sort: null,
    });
    // A fresh copy each time: changing one never changes the frozen default.
    const a = defaultViewSettings();
    a.columns.pop();
    a.window.from = "2026-01-01";
    expect(DEFAULT_VIEW_SETTINGS.columns).toHaveLength(DEFAULT_GANTT_COLUMNS.length);
    expect(DEFAULT_VIEW_SETTINGS.window.from).toBeNull();
  });

  it("reads a full view unchanged", () => {
    const s = {
      filter: "critical",
      horizon: "full",
      zoom: "month",
      columns: ["start", "finish"],
      window: { from: "2026-03-01", to: "2026-06-30" },
      baseline: false,
      critical: true,
      deps: false,
      links: "selected",
      trace: "up",
      linkStyle: "clean",
      load: false,
      fields: ["schedule_rag", "Text1"],
      fieldFilter: { key: "schedule_rag", op: "icon", value: "circle-red" },
      sort: { key: "Text1", dir: "desc" },
    } as const;
    expect(parseViewSettings(s)).toEqual(s);
    expect(viewSettingsSchema.safeParse(s).success).toBe(true);
  });

  it("reads the old localStorage blob (no filter, columns or window)", () => {
    expect(
      parseViewSettings({ zoom: "day", deps: false, critical: false, baseline: true, load: false })
    ).toEqual({
      ...defaultViewSettings(),
      zoom: "day",
      deps: false,
      critical: false,
      load: false,
    });
  });

  it("drops each bad field to its default and ignores unknown keys", () => {
    const s = parseViewSettings({
      filter: "everything",
      horizon: "sideways",
      zoom: "decade",
      columns: "start",
      window: { from: "2026-02-30", to: "soon" },
      baseline: "yes",
      critical: 1,
      deps: null,
      links: "some",
      load: undefined,
      password: "hunter2",
    });
    expect(s).toEqual(defaultViewSettings());
    expect(Object.keys(s)).not.toContain("password");
    expect(parseViewSettings(null)).toEqual(defaultViewSettings());
    expect(parseViewSettings([1, 2])).toEqual(defaultViewSettings());
    expect(parseViewSettings("critical")).toEqual(defaultViewSettings());
  });

  it("keeps custom field columns, filter and sort (1.22)", () => {
    const s = parseViewSettings({
      fields: ["a", " a ", "b", 3, "", "x".repeat(81), ...Array.from({ length: 20 }, (_, i) => `f${i}`)],
      fieldFilter: { key: "rag", op: "lt", value: "0" },
      sort: { key: "rag", dir: "asc" },
    });
    expect(s.fields).toHaveLength(12);
    expect(s.fields.slice(0, 3)).toEqual(["a", "b", "f0"]);
    expect(s.fieldFilter).toEqual({ key: "rag", op: "lt", value: "0" });
    expect(s.sort).toEqual({ key: "rag", dir: "asc" });
    // Bad shapes fall back to none, without losing the rest of the view.
    const bad = parseViewSettings({
      zoom: "day",
      fields: "rag",
      fieldFilter: { key: "rag", op: "icon", value: "unicorn" },
      sort: { key: "rag", dir: "sideways" },
    });
    expect(bad).toEqual({ ...defaultViewSettings(), zoom: "day" });
    expect(parseViewSettings({ fieldFilter: { key: "", op: "eq", value: "" } }).fieldFilter).toBeNull();
    expect(settingsForSave({ fields: ["rag"], fieldFilter: { key: "rag", op: "error", value: "" } })).toMatchObject({
      fields: ["rag"],
      fieldFilter: { key: "rag", op: "error", value: "" },
      sort: null,
    });
    expect(viewSettingsSchema.safeParse({ ...defaultViewSettings(), sort: { key: "rag", dir: "up" } }).success).toBe(false);
  });

  it("keeps the 1.25 link modes, trace direction and clean style", () => {
    for (const links of ["all", "critical", "neighbours", "selected", "cross"] as const) {
      expect(parseViewSettings({ links }).links).toBe(links);
      expect(settingsForSave({ links }).links).toBe(links);
    }
    // A view saved before 1.25 traces both ways in the standard style.
    const old = parseViewSettings({ links: "selected" });
    expect(old.trace).toBe("both");
    expect(old.linkStyle).toBe("standard");
    expect(parseViewSettings({ trace: "down", linkStyle: "clean" })).toMatchObject({
      trace: "down",
      linkStyle: "clean",
    });
    expect(parseViewSettings({ trace: "sideways", linkStyle: "neon" })).toMatchObject({
      trace: "both",
      linkStyle: "standard",
    });
    expect(viewSettingsSchema.safeParse({ ...defaultViewSettings(), trace: "left" }).success).toBe(false);
  });

  it("keeps the links mode (all by default, or selected only)", () => {
    expect(parseViewSettings({}).links).toBe("all");
    expect(parseViewSettings({ links: "selected" }).links).toBe("selected");
    expect(parseViewSettings({ links: "none" }).links).toBe("all");
    expect(settingsForSave({ links: "selected" }).links).toBe("selected");
    expect(viewSettingsSchema.safeParse({ ...defaultViewSettings(), links: "half" }).success).toBe(false);
  });

  it("accepts resource filters by id only", () => {
    expect(parseViewSettings({ filter: "res:crew-42" }).filter).toBe("res:crew-42");
    expect(parseViewSettings({ filter: "res:" }).filter).toBeNull();
    expect(parseViewSettings({ filter: "res:<script>" }).filter).toBeNull();
    expect(parseViewSettings({ filter: "mine" }).filter).toBe("mine");
  });

  it("keeps columns in table order, once each, and allows none", () => {
    expect(normalizeColumns(["finish", "status", "finish", "bogus", "start"])).toEqual([
      "status",
      "start",
      "finish",
    ]);
    expect(parseViewSettings({ columns: [] }).columns).toEqual([]);
    expect(normalizeColumns(undefined)).toEqual([...DEFAULT_GANTT_COLUMNS]);
  });

  it("offers Deadline as an optional column, off by default and kept in table order", () => {
    expect(GANTT_COLUMNS).toContain("deadline");
    expect(DEFAULT_GANTT_COLUMNS).not.toContain("deadline");
    expect(DEFAULT_GANTT_COLUMNS).toEqual(GANTT_COLUMNS.filter((c) => c !== "deadline" && c !== "mode"));
    // A view saved before 1.15 lists its own columns: no Deadline appears.
    expect(parseViewSettings({ columns: ["start", "finish", "duration"] }).columns).toEqual([
      "start",
      "finish",
      "duration",
    ]);
    // Turned on, it sits between Finish and Duration.
    expect(normalizeColumns(["duration", "deadline", "finish"])).toEqual(["finish", "deadline", "duration"]);
    expect(settingsForSave({ columns: ["deadline"] }).columns).toEqual(["deadline"]);
  });

  it("offers Mode as an optional icon column, off by default and first", () => {
    expect(GANTT_COLUMNS[0]).toBe("mode");
    expect(DEFAULT_GANTT_COLUMNS).not.toContain("mode");
    expect(normalizeColumns(["finish", "mode"])).toEqual(["mode", "finish"]);
    expect(settingsForSave({ columns: ["mode"] }).columns).toEqual(["mode"]);
  });

  it("saves and reads the Missed deadline filter", () => {
    expect(parseViewSettings({ filter: "missed_deadline" }).filter).toBe("missed_deadline");
    expect(settingsForSave({ filter: "missed_deadline" }).filter).toBe("missed_deadline");
  });

  it("swaps a back-to-front date window and keeps one-sided windows", () => {
    expect(parseViewSettings({ window: { from: "2026-09-01", to: "2026-03-01" } }).window).toEqual({
      from: "2026-03-01",
      to: "2026-09-01",
    });
    expect(parseViewSettings({ window: { from: "2026-03-01" } }).window).toEqual({
      from: "2026-03-01",
      to: null,
    });
  });

  it("settingsForSave returns strict settings (what the server stores)", () => {
    const saved = settingsForSave({ zoom: "quarter", extra: 1, columns: ["duration", "start"] });
    expect(saved.zoom).toBe("quarter");
    expect(saved.columns).toEqual(["start", "duration"]);
    expect(viewSettingsSchema.parse(saved)).toEqual(saved);
    expect(viewSettingsSchema.safeParse({ ...saved, extra: 1 }).success).toBe(false);
    expect(
      viewSettingsSchema.safeParse({ ...saved, window: { from: "2026-05-01", to: "2026-04-01" } })
        .success
    ).toBe(false);
  });

  it("compares views by their parsed settings", () => {
    const a = defaultViewSettings();
    expect(sameViewSettings(a, { ...a, columns: [...a.columns].reverse() })).toBe(true);
    expect(sameViewSettings(a, { ...a, zoom: "day" })).toBe(false);
  });
});

describe("applying settings to the Gantt", () => {
  it("lays the table out from the chosen columns", () => {
    // Every column: the Gantt's original fixed layout.
    expect(tableColumnsLayout(DEFAULT_GANTT_COLUMNS)).toEqual({
      columns: [...DEFAULT_GANTT_COLUMNS],
      template: "minmax(200px,1fr) 88px 100px 44px 34px 70px 70px 44px",
      minWidth: 740,
    });
    // Mode adds a 30px icon column first; Deadline one 70px date column after Finish.
    expect(tableColumnsLayout(GANTT_COLUMNS)).toEqual({
      columns: [...GANTT_COLUMNS],
      template: "minmax(200px,1fr) 30px 88px 100px 44px 34px 70px 70px 70px 44px",
      minWidth: 840,
    });
    const slim = tableColumnsLayout(["finish", "start"]);
    expect(slim.template).toBe("minmax(200px,1fr) 70px 70px");
    expect(slim.minWidth).toBe(430);
    expect(tableColumnsLayout([]).template).toBe("minmax(200px,1fr)");
    // Custom field columns: 96px each, after the built-in ones.
    const withFields = tableColumnsLayout(["finish"], 2);
    expect(withFields.template).toBe("minmax(200px,1fr) 70px 96px 96px");
    expect(withFields.minWidth).toBe(200 + 90 + 70 + 192);
  });

  it("clips the timeline to the date window, end by end", () => {
    const auto = { start: isoToDay("2026-01-05"), end: isoToDay("2026-12-27") };
    expect(windowedRange(auto, { from: null, to: null }, isoToDay)).toEqual(auto);
    expect(windowedRange(auto, { from: "2026-03-01", to: "2026-04-30" }, isoToDay)).toEqual({
      start: isoToDay("2026-03-01"),
      end: isoToDay("2026-04-30"),
    });
    expect(windowedRange(auto, { from: "2026-03-01", to: null }, isoToDay)).toEqual({
      start: isoToDay("2026-03-01"),
      end: auto.end,
    });
    // A window after the programme still draws the window.
    expect(windowedRange(auto, { from: "2027-06-01", to: null }, isoToDay)).toEqual({
      start: isoToDay("2027-06-01"),
      end: isoToDay("2027-06-01"),
    });
  });

  it("labels the window for the toolbar", () => {
    const f = (iso: string) => iso.slice(5);
    expect(windowLabel({ from: null, to: null }, f)).toBe("All dates");
    expect(windowLabel({ from: "2026-03-01", to: "2026-04-30" }, f)).toBe("03-01 – 04-30");
    expect(windowLabel({ from: "2026-03-01", to: null }, f)).toBe("From 03-01");
    expect(windowLabel({ from: null, to: "2026-04-30" }, f)).toBe("Until 04-30");
  });

  it("re-points a resource filter after a restore, or drops it", () => {
    const s = { ...defaultViewSettings(), filter: "res:old" as const };
    expect(remapResourceFilter(s, new Map([["old", "new"]])).filter).toBe("res:new");
    expect(remapResourceFilter(s, new Map()).filter).toBeNull();
    const chip = { ...defaultViewSettings(), filter: "critical" as const };
    expect(remapResourceFilter(chip, new Map()).filter).toBe("critical");
  });
});
