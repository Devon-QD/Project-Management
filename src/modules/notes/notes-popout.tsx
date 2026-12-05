"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { PreviewFile } from "@/lib/files/preview-kind";
import { notesChannelName, writeDockOpen } from "@/modules/notes/dock-layout";
import { NotesPane, type PaneTab } from "@/modules/notes/notes-pane";

/**
 * The notes pane in its own window (1.14.0). Tells the project window it
 * is open (that window shows "Bring notes back" instead of its pane) and
 * when it closes or docks again.
 */
export function NotesPopout({ projectId, noteId }: { projectId: string; noteId: string | null }) {
  const [tab, setTab] = useState<PaneTab>("notes");
  const [preview, setPreview] = useState<PreviewFile | null>(null);
  const [focus, setFocus] = useState<{ id: string | null; n: number }>({ id: noteId, n: 0 });
  const channel = useRef<BroadcastChannel | null>(null);
  const current = useRef<string | null>(noteId);
  const [canDock, setCanDock] = useState(false);

  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const ch = new BroadcastChannel(notesChannelName(projectId));
    channel.current = ch;
    setCanDock(true);
    const hello = () => ch.postMessage({ type: "popout-open" });
    hello();
    ch.onmessage = (e: MessageEvent<{ type?: string; noteId?: string | null }>) => {
      if (e.data?.type === "ping") hello();
      else if (e.data?.type === "dock-request") window.close();
      else if (e.data?.type === "focus-note") {
        setTab("notes");
        setFocus((f) => ({ id: e.data?.noteId ?? null, n: f.n + 1 }));
      }
    };
    const bye = () => ch.postMessage({ type: "popout-closed" });
    window.addEventListener("pagehide", bye);
    return () => {
      window.removeEventListener("pagehide", bye);
      bye();
      ch.close();
      channel.current = null;
    };
  }, [projectId]);

  const dock = useCallback((id: string | null) => {
    // A project window still loading reads this when it mounts.
    writeDockOpen(true);
    channel.current?.postMessage({ type: "dock", noteId: id });
    // Closing at once can drop the message before the project window has it.
    window.setTimeout(() => window.close(), 250);
  }, []);

  return (
    <NotesPane
      projectId={projectId}
      variant="popout"
      tab={tab}
      onTab={setTab}
      preview={preview}
      onClearPreview={() => {
        setPreview(null);
        setTab("notes");
      }}
      focus={focus}
      onOpenNote={(id) => {
        current.current = id;
      }}
      onDock={canDock ? dock : undefined}
    />
  );
}
