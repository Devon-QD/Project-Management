import { listTasks } from "@/modules/tasks/store";
import { listDailyLogs } from "@/modules/field/daily-logs";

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

/** Next 21 days of unfinished task finishes = look-ahead. */
export function lookAhead(projectId: string, fromDate = new Date()) {
  const end = new Date(fromDate);
  end.setUTCDate(end.getUTCDate() + 21);
  const from = fromDate.toISOString().slice(0, 10);
  const to = end.toISOString().slice(0, 10);
  return listTasks(projectId)
    .filter(
      (t) =>
        t.status !== "done" &&
        t.end_date &&
        t.end_date >= from &&
        t.end_date <= to
    )
    .map((t) => ({
      id: t.id,
      date: t.end_date!,
      title: t.title,
      kind: "look_ahead" as const,
      status: t.status,
    }));
}
