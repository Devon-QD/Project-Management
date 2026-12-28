const WORDS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/** "Three things are waiting on you, and one is late". */
export function homeHeadline(waiting: number, late: number): string {
  const word = (n: number) => WORDS[n] ?? String(n);
  const lateWords = `${word(late)} ${late === 1 ? "task is" : "tasks are"} late`;
  if (!waiting) return late ? lateWords : "You’re all caught up";
  const first = `${word(waiting)} thing${waiting === 1 ? " is" : "s are"} waiting on you`;
  return late ? `${first}, and ${lateWords[0]!.toLowerCase()}${lateWords.slice(1)}` : first;
}
