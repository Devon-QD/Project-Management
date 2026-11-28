import { tzDateIso } from "@/lib/schedule/progress";
import { listDailyLogs } from "@/modules/field/daily-logs";
import {
  lookaheadDisplayDate,
  lookaheadLeaves,
  lookaheadWindow,
} from "@/modules/schedule/lookahead";
import { listTasks } from "@/modules/tasks/store";

export type CalendarEvent = {
  id: string;
  date: string;
  title: string;
  kind: "task_start" | "task_end" | "daily_log" | "look_ahead";
};

export function projectCalendar(projectId: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const t of listTasks(projectId)) {
    if (t.start_date) {
      events.push({
        id: `${t.id}-start`,
        date: t.start_date,
        title: `Start: ${t.title}`,
        kind: "task_start",
      });
    }
    if (t.end_date) {
      events.push({
        id: `${t.id}-end`,
        date: t.end_date,
        title: `Finish: ${t.title}`,
        kind: "task_end",
      });
    }
  }
  for (const l of listDailyLogs(projectId)) {
    events.push({
      id: l.id,
      date: l.log_date,
      title: `Log: ${l.weather}`,
      kind: "daily_log",
    });
  }
  return events.sort((a, b) => a.date.localeCompare(b.date));
}

/** Same 21-day unfinished-leaf query as the Gantt filter and weekly report. */
export function lookAhead(projectId: string, asOf: string | Date = tzDateIso()) {
  const iso = typeof asOf === "string" ? asOf.slice(0, 10) : tzDateIso(asOf);
  const window = lookaheadWindow(iso);
  return lookaheadLeaves(listTasks(projectId), iso)
    .map((t) => ({
      id: t.id,
      date: lookaheadDisplayDate(t, window),
      title: t.title,
      kind: "look_ahead" as const,
      status: t.status,
      at_risk: t.at_risk === true,
    }))
    .sort(
      (a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)
    );
}
