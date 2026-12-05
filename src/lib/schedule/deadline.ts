/**
 * Task deadlines (1.15). Pure, so the Gantt, the drawer, levelling and the
 * server all read a deadline the same way.
 *
 * A deadline never moves a task (that is what constraints do). CPM caps the
 * late finish with it (`CpmTask.deadline`), so float goes negative when the
 * task is planned to finish after it, as in Microsoft Project.
 *
 * A task generated from a contract deadline (`contract_deadline_id`) works
 * to that deadline's date, labelled "from contract", whatever its own field
 * says.
 */
import { countWorkingDays, type WorkCalendar } from "@/lib/working-days";

export type DeadlineSource = "task" | "contract";

export type ResolvedDeadline = {
  /** YYYY-MM-DD. */
  date: string;
  source: DeadlineSource;
};

type DeadlineTask = {
  id: string;
  deadline?: string | null;
  contract_deadline_id?: string | null;
};

function day(v: string | null | undefined): string | null {
  if (!v) return null;
  const s = String(v).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/**
 * The deadline a task works to: its contract deadline's date when it has
 * one (task id → date, from the server), else its own `deadline`.
 */
export function deadlineOf(
  task: DeadlineTask,
  contractDeadlines?: Readonly<Record<string, string>> | null
): ResolvedDeadline | null {
  const fromContract = task.contract_deadline_id
    ? day(contractDeadlines?.[task.id])
    : null;
  if (fromContract) return { date: fromContract, source: "contract" };
  const own = day(task.deadline);
  return own ? { date: own, source: "task" } : null;
}

/** Just the date, for engines that do not care where it came from. */
export function deadlineDate(
  task: DeadlineTask,
  contractDeadlines?: Readonly<Record<string, string>> | null
): string | null {
  return deadlineOf(task, contractDeadlines)?.date ?? null;
}

/** The bar finishes after its deadline (calendar dates; inclusive finish). */
export function finishesAfterDeadline(
  finish: string | null | undefined,
  deadline: string | null | undefined
): boolean {
  const f = day(finish);
  const d = day(deadline);
  return Boolean(f && d && f > d);
}

function nextDay(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

function plural(n: number, word: string) {
  return `${n} ${word}${n === 1 ? "" : "s"}`;
}

export type DeadlineStatus = {
  /**
   * early / on / late: still to finish. met / missed: finished.
   */
  state: "early" | "on" | "late" | "met" | "missed";
  /** Working days between the finish and the deadline (never negative). */
  days: number;
  /** Plain words: "Finishes 3 working days after its deadline". */
  text: string;
};

/**
 * How the task's finish sits against its deadline, in working days on the
 * task's calendar. A finish on a non-working day just after the deadline
 * still counts as late (at least one day), so the words match the red marker.
 */
export function deadlineStatus(input: {
  deadline: string;
  /** Planned finish (inclusive). */
  finish: string | null | undefined;
  /** When set and the task is done, used instead of the planned finish. */
  actualFinish?: string | null;
  done?: boolean;
  calendar?: WorkCalendar | null;
}): DeadlineStatus | null {
  const deadline = day(input.deadline);
  const finish = day(input.done ? (input.actualFinish ?? input.finish) : input.finish);
  if (!deadline || !finish) return null;
  const cal = input.calendar ?? null;
  if (finish > deadline) {
    const days = Math.max(1, countWorkingDays(nextDay(deadline), finish, cal));
    return input.done
      ? { state: "missed", days, text: `Finished ${plural(days, "working day")} after its deadline` }
      : { state: "late", days, text: `Finishes ${plural(days, "working day")} after its deadline` };
  }
  const days = finish === deadline ? 0 : countWorkingDays(nextDay(finish), deadline, cal);
  if (input.done) {
    return {
      state: "met",
      days,
      text: days === 0 ? "Finished on its deadline" : `Finished ${plural(days, "working day")} before its deadline`,
    };
  }
  return days === 0
    ? { state: "on", days: 0, text: "Finishes on its deadline" }
    : { state: "early", days, text: `Finishes ${plural(days, "working day")} before its deadline` };
}
