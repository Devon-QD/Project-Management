/** Nested holds so two open editors don't clear the flag on the first close. */
let holds = 0;

export function acquireLiveHold() {
  if (typeof document === "undefined") return () => {};
  holds += 1;
  document.documentElement.dataset.liveHold = "1";
  return () => {
    holds = Math.max(0, holds - 1);
    if (holds === 0) delete document.documentElement.dataset.liveHold;
  };
}
