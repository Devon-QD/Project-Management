"use client";

import { useEffect, useState } from "react";

import {
  SEEN_VERSION_STORAGE_KEY,
  hasUnseenRelease,
  readSeenVersion,
  writeSeenVersion,
} from "@/lib/changelog";
import { APP_VERSION } from "@/lib/constants";

const SEEN_EVENT = "pm-tu:seen-version";

/** True while this browser has not opened What's new for the running version. */
export function useUnseenRelease(): boolean {
  const [unseen, setUnseen] = useState(false);

  useEffect(() => {
    const check = () => setUnseen(hasUnseenRelease(APP_VERSION, readSeenVersion()));
    check();
    const onStorage = (e: StorageEvent) => {
      if (e.key === SEEN_VERSION_STORAGE_KEY) check();
    };
    window.addEventListener(SEEN_EVENT, check);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(SEEN_EVENT, check);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return unseen;
}

/** Record that What's new was opened for the running version. */
export function markReleaseSeen(): void {
  writeSeenVersion(APP_VERSION);
  window.dispatchEvent(new Event(SEEN_EVENT));
}
