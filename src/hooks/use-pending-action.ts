"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * `const [pending, run] = usePendingAction()`: like `useTransition`, but
 * `pending` covers only the work this component passed to `run` (1.45.2).
 *
 * React 19 entangles async transitions. While any `startTransition(async …)`
 * on the page is still running, every `useTransition`'s isPending stays true,
 * and a router refresh started meanwhile joins the same lane. A button with
 * `disabled={isPending}` then waited for unrelated work: on the schedule page
 * the import wizard's Next button stayed disabled until a Gantt read, a page
 * refresh or an import job elsewhere finished (seconds, sometimes minutes).
 * Counting our own calls keeps the button about its own work.
 *
 * The work is not a transition: its state updates render at normal priority
 * (after an `await` they already did under useTransition). Server actions
 * and router.refresh() still run in Next.js's own transitions. An error the
 * work throws reaches the nearest error boundary, as with useTransition.
 */
export function usePendingAction(): [boolean, (work: () => unknown) => void] {
  const [count, setCount] = useState(0);
  const [, setFailure] = useState<null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback((work: () => unknown) => {
    setCount((c) => c + 1);
    const settle = () => {
      if (mounted.current) setCount((c) => Math.max(0, c - 1));
    };
    const fail = (err: unknown) => {
      settle();
      if (mounted.current) {
        // Thrown during render: the error boundary shows it.
        setFailure(() => {
          throw err;
        });
      } else {
        void Promise.reject(err);
      }
    };
    let result: unknown;
    try {
      result = work();
    } catch (err) {
      fail(err);
      return;
    }
    Promise.resolve(result).then(settle, fail);
  }, []);

  return [count > 0, run];
}
