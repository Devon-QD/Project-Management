import { describe, expect, it } from "vitest";

import {
  activeProjectGroup,
  activeProjectSection,
  isGanttPopoutPath,
  isTabActive,
  sectionTitleMatches,
} from "@/components/layout/project-section";

const id = "p1";
const overview = `/projects/${id}`;
const tabs = [
  { href: overview, label: "Overview" },
  { href: `${overview}/schedule`, label: "Schedule" },
  { href: `${overview}/procurement`, label: "Procurement" },
  { href: `${overview}/field`, label: "Field" },
  { href: `${overview}/settings`, label: "Settings" },
];

describe("activeProjectSection", () => {
  it("uses Overview only on the exact project root", () => {
    expect(activeProjectSection(overview, tabs, overview)).toBe("Overview");
    expect(
      activeProjectSection(`${overview}/procurement`, tabs, overview)
    ).toBe("Procurement");
  });

  it("picks the longest matching tab for nested routes", () => {
    expect(
      activeProjectSection(`${overview}/field/photos`, tabs, overview)
    ).toBe("Field");
  });

  it("labels the pop-out Gantt route instead of Schedule", () => {
    expect(isGanttPopoutPath(`${overview}/schedule/gantt`)).toBe(true);
    expect(isGanttPopoutPath(`${overview}/schedule`)).toBe(false);
    expect(
      activeProjectSection(`${overview}/schedule/gantt`, tabs, overview)
    ).toBe("Gantt");
  });

  it("uses view switcher labels for Roadmap / Forecast without project tabs", () => {
    expect(
      activeProjectSection(`${overview}/roadmap`, tabs, overview)
    ).toBe("Roadmap");
    expect(
      activeProjectSection(`${overview}/insights`, tabs, overview)
    ).toBe("Forecast");
  });
});

describe("activeProjectGroup", () => {
  const groups = [
    { label: "Overview", items: [{ href: overview, label: "Overview" }] },
    {
      label: "Schedule",
      items: [{ href: `${overview}/schedule`, label: "Schedule" }],
      also: [`${overview}/roadmap`],
    },
    {
      label: "Money",
      items: [
        { href: `${overview}/budget`, label: "Budget" },
        { href: `${overview}/cost`, label: "Cost" },
      ],
    },
  ];
  const at = (path: string) => activeProjectGroup(path, groups, overview)?.label;

  it("lights the group that holds the page", () => {
    expect(at(overview)).toBe("Overview");
    expect(at(`${overview}/cost`)).toBe("Money");
    expect(at(`${overview}/roadmap`)).toBe("Schedule");
    expect(at(`${overview}/unknown`)).toBeUndefined();
  });
});

describe("isTabActive", () => {
  it("does not treat nested tabs as Overview", () => {
    expect(isTabActive(`${overview}/tasks`, overview, overview)).toBe(false);
    expect(isTabActive(overview, overview, overview)).toBe(true);
  });
});

describe("sectionTitleMatches", () => {
  it("treats the tab label as a restated title", () => {
    expect(sectionTitleMatches("Procurement", "Procurement")).toBe(true);
    expect(sectionTitleMatches("Field", "Field")).toBe(true);
    expect(sectionTitleMatches("Cost & EVM", "Cost")).toBe(true);
    expect(sectionTitleMatches("Project settings", "Settings")).toBe(false);
    expect(sectionTitleMatches("Photos · Site Mode", "Field")).toBe(false);
  });
});
