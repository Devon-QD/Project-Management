"use client";

import { NotebookPen } from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import type { PreviewFile } from "@/lib/files/preview-kind";
import { cn } from "@/lib/utils";
import ganttStyles from "@/modules/schedule/gantt.module.css";
import {
  NOTES_DOCK_DEFAULT_PX,
  NOTES_DOCK_MAX_PX,
  NOTES_DOCK_MIN_PX,
  NOTES_PHONE_MAX_PX,
  clampDockWidth,
  dockWidthFromPointer,
  notesChannelName,
  notesDockAvailable,
  notesPopoutUrl,
  readDockOpen,
  readDockWidth,
  writeDockOpen,
  writeDockWidth,
} from "@/modules/notes/dock-layout";
import { NotesDockContext, type NotesDockApi } from "@/modules/notes/notes-dock-context";
import { NotesPane, type PaneTab } from "@/modules/notes/notes-pane";
import styles from "@/modules/notes/notes.module.css";

const PHONE_QUERY = `(max-width: ${NOTES_PHONE_MAX_PX}px)`;

function subscribePhone(cb: () => void) {
  const mq = window.matchMedia(PHONE_QUERY);
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}

function useIsPhone() {
  return useSyncExternalStore(
    subscribePhone,
    () => window.matchMedia(PHONE_QUERY).matches,
    () => false
  );
}

type Focus = { id: string | null; n: number };

/** Opens the pane at `?note=<id>` (the "From notes" chip on Tasks), then drops the param. */
function NoteParam({ onNote }: { onNote: (id: string) => void }) {
  const params = useSearchParams();
  const note = params.get("note");
  useEffect(() => {
    if (!note) return;
    onNote(note);
    const url = new URL(window.location.href);
    url.searchParams.delete("note");
    window.history.replaceState(window.history.state, "", url.toString());
  }, [note, onNote]);
  return null;
}

/**
 * Meeting notes beside Schedule, Tasks and Documents (1.14.0). Wraps the
 * project page in a row: the page, the Gantt-style resize handle, then the
 * pane. The row is always rendered so opening the pane never remounts the
 * page under it. Phones get a full-screen sheet instead.
 */
export function ProjectNotesDock({
  projectId,
  enabled,
  children,
}: {
  projectId: string;
  /** meetings.view on this project. */
  enabled: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const available = enabled && notesDockAvailable(pathname);
  const isPhone = useIsPhone();
  const [open, setOpen] = useState(false);
  const [popped, setPopped] = useState(false);
  const [tab, setTab] = useState<PaneTab>("notes");
  const [preview, setPreview] = useState<PreviewFile | null>(null);
  const [focus, setFocus] = useState<Focus | null>(null);
  const [width, setWidth] = useState(NOTES_DOCK_DEFAULT_PX);
  const [resizing, setResizing] = useState(false);
  const rowRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<Window | null>(null);
  const channelRef = useRef<BroadcastChannel | null>(null);
  const lastNoteRef = useRef<string | null>(null);

  // Remembered per browser: open or closed, and how wide.
  useEffect(() => {
    setWidth(readDockWidth(window.innerWidth));
    if (readDockOpen()) setOpen(true);
  }, []);

  const setOpenRemembered = useCallback((next: boolean) => {
    setOpen(next);
    writeDockOpen(next);
  }, []);

  // A popped-out window says when it opens, closes, or asks to dock again.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(notesChannelName(projectId));
    channelRef.current = ch;
    ch.onmessage = (e: MessageEvent<{ type?: string; noteId?: string | null }>) => {
      const type = e.data?.type;
      if (type === "popout-open") {
        setPopped(true);
        setOpen(false);
      } else if (type === "popout-closed") {
        setPopped(false);
      } else if (type === "dock") {
        setPopped(false);
        setFocus((f) => ({ id: e.data?.noteId ?? null, n: (f?.n ?? 0) + 1 }));
        setOpenRemembered(true);
      }
    };
    ch.postMessage({ type: "ping" });
    return () => {
      ch.close();
      channelRef.current = null;
    };
  }, [projectId, setOpenRemembered]);

  // Without BroadcastChannel, notice the popped window closing.
  useEffect(() => {
    if (!popped || typeof BroadcastChannel !== "undefined") return;
    const t = window.setInterval(() => {
      if (!popupRef.current || popupRef.current.closed) setPopped(false);
    }, 1000);
    return () => window.clearInterval(t);
  }, [popped]);

  const openNotes = useCallback(
    (noteId?: string | null) => {
      setTab("notes");
      setFocus((f) => ({ id: noteId ?? null, n: (f?.n ?? 0) + 1 }));
      if (popped && popupRef.current && !popupRef.current.closed) {
        channelRef.current?.postMessage({ type: "focus-note", noteId: noteId ?? null });
        popupRef.current.focus();
        return;
      }
      setOpenRemembered(true);
    },
    [popped, setOpenRemembered]
  );

  const openPreview = useCallback(
    (file: PreviewFile) => {
      setPreview(file);
      setTab("preview");
      setOpenRemembered(true);
    },
    [setOpenRemembered]
  );

  const close = useCallback(() => setOpenRemembered(false), [setOpenRemembered]);

  const popOut = useCallback(
    (noteId: string | null) => {
      const w = window.open(
        notesPopoutUrl(projectId, noteId),
        `pm-tu-notes-${projectId}`,
        "popup=yes,width=560,height=880"
      );
      if (!w) return;
      popupRef.current = w;
      setPopped(true);
      setOpenRemembered(false);
    },
    [projectId, setOpenRemembered]
  );

  const bringBack = useCallback(() => {
    channelRef.current?.postMessage({ type: "dock-request" });
    try {
      popupRef.current?.close();
    } catch {
      /* another origin or already closed */
    }
    setPopped(false);
    setFocus((f) => ({ id: lastNoteRef.current, n: (f?.n ?? 0) + 1 }));
    setOpenRemembered(true);
  }, [setOpenRemembered]);

  const api = useMemo<NotesDockApi>(
    () => ({ available, openNotes, openPreview, close }),
    [available, openNotes, openPreview, close]
  );

  const showDocked = available && open && !isPhone;
  const showSheet = available && open && isPhone;

  // The pane sticks to the top of the scrolling main area and fills what
  // is visible of it, so the editor never runs off the bottom.
  useLayoutEffect(() => {
    if (!showDocked) return;
    const aside = asideRef.current;
    const row = rowRef.current;
    if (!aside || !row) return;
    const main = document.getElementById("main-content");
    let raf = 0;
    const measure = () => {
      raf = 0;
      const box = main?.getBoundingClientRect();
      const bottom = box ? box.bottom : window.innerHeight;
      const top = Math.max(box ? box.top : 0, row.getBoundingClientRect().top);
      aside.style.height = `${Math.max(280, Math.round(bottom - top))}px`;
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(measure);
    };
    measure();
    main?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      if (raf) cancelAnimationFrame(raf);
      main?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [showDocked]);

  // Phone sheet: Escape closes it, and the page under it does not scroll.
  useEffect(() => {
    if (!showSheet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) close();
    };
    window.addEventListener("keydown", onKey);
    const html = document.documentElement;
    const prev = html.style.overflow;
    html.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      html.style.overflow = prev;
    };
  }, [showSheet, close]);

  function onHandleDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setResizing(true);
  }

  function onHandleMove(e: ReactPointerEvent<HTMLButtonElement>) {
    if (!resizing || !rowRef.current) return;
    const right = rowRef.current.getBoundingClientRect().right;
    setWidth(dockWidthFromPointer(e.clientX, right, window.innerWidth));
  }

  function onHandleUp() {
    if (!resizing) return;
    setResizing(false);
    writeDockWidth(width);
  }

  function nudge(delta: number) {
    const next = clampDockWidth(width + delta, window.innerWidth);
    setWidth(next);
    writeDockWidth(next);
  }

  const pane = (variant: "dock" | "sheet") => (
    <NotesPane
      projectId={projectId}
      variant={variant}
      tab={tab}
      onTab={setTab}
      preview={preview}
      onClearPreview={() => {
        setPreview(null);
        setTab("notes");
      }}
      focus={focus}
      onOpenNote={(id) => {
        lastNoteRef.current = id;
      }}
      onClose={close}
      onPopOut={variant === "dock" ? popOut : undefined}
    />
  );

  return (
    <NotesDockContext.Provider value={api}>
      {enabled ? (
        <Suspense fallback={null}>
          <NoteParam onNote={openNotes} />
        </Suspense>
      ) : null}
      <div
        ref={rowRef}
        className="flex items-start"
        data-notes-dock={showDocked ? "open" : popped ? "popped" : "closed"}
        style={resizing ? { cursor: "col-resize", userSelect: "none" } : undefined}
      >
        {/* pm-page-slot: each page still fades in as it mounts (globals.css). */}
        <div className="pm-page-slot min-w-0 flex-1">{children}</div>
        {showDocked ? (
          <div ref={asideRef} className={styles.dock}>
            <button
              type="button"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize meeting notes"
              aria-valuemin={NOTES_DOCK_MIN_PX}
              aria-valuemax={NOTES_DOCK_MAX_PX}
              aria-valuenow={width}
              data-testid="notes-dock-handle"
              title="Drag to resize · double-click resets"
              className={ganttStyles.splitHandle}
              onPointerDown={onHandleDown}
              onPointerMove={onHandleMove}
              onPointerUp={onHandleUp}
              onPointerCancel={() => setResizing(false)}
              onDoubleClick={() => {
                const next = clampDockWidth(NOTES_DOCK_DEFAULT_PX, window.innerWidth);
                setWidth(next);
                writeDockWidth(next);
              }}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  nudge(24);
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  nudge(-24);
                } else if (e.key === "Home" || e.key === "Enter") {
                  e.preventDefault();
                  nudge(NOTES_DOCK_DEFAULT_PX - width);
                }
              }}
            >
              <span className={ganttStyles.splitGrip} aria-hidden />
            </button>
            <aside
              aria-label="Meeting notes"
              data-testid="notes-dock"
              className={cn(styles.pane, styles.dockPane)}
              style={{ width }}
            >
              {pane("dock")}
            </aside>
          </div>
        ) : null}
      </div>
      {showSheet ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Meeting notes"
          data-testid="notes-sheet"
          className={cn(styles.pane, styles.sheet)}
        >
          {pane("sheet")}
        </div>
      ) : null}
      {available && !open ? (
        popped ? (
          <button
            type="button"
            className={isPhone ? styles.fab : styles.edgeTab}
            onClick={bringBack}
            data-testid="notes-dock-toggle"
            title="Meeting notes are open in another window. Bring them back here."
          >
            <NotebookPen className="size-4" aria-hidden />
            <span className={isPhone ? undefined : styles.edgeTabLabel}>Bring notes back</span>
          </button>
        ) : (
          <button
            type="button"
            className={isPhone ? styles.fab : styles.edgeTab}
            onClick={() => openNotes(lastNoteRef.current)}
            aria-expanded={false}
            data-testid="notes-dock-toggle"
            title="Meeting notes"
          >
            <NotebookPen className="size-4" aria-hidden />
            <span className={isPhone ? undefined : styles.edgeTabLabel}>Notes</span>
          </button>
        )
      ) : null}
    </NotesDockContext.Provider>
  );
}
