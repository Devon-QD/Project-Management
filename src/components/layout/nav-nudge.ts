/**
 * Free a page change that React has left waiting (1.57.2).
 *
 * After a click, the router holds the next page until its data arrives. Now
 * and then (about 1 click in 70 made while a page is still settling) React
 * misses that the data has come, and the old page stays until something else
 * on it changes. Any state update makes React look again, so while a page
 * change is under way `tick` makes a small one twice a second.
 */
export const NAV_START_EVENT = "pm-tu:nav-start";

export const NAV_NUDGE_MS = 500;
/** Give up after this long: the page change failed or led to the same page. */
export const NAV_NUDGE_FOR_MS = 60_000;

export function createNavNudge(tick: () => void) {
  let timer: ReturnType<typeof setInterval> | null = null;
  const stop = () => {
    if (timer) clearInterval(timer);
    timer = null;
  };
  const start = () => {
    stop();
    let left = NAV_NUDGE_FOR_MS / NAV_NUDGE_MS;
    timer = setInterval(() => {
      if (left-- <= 0) return stop();
      tick();
    }, NAV_NUDGE_MS);
  };
  return { start, stop };
}
