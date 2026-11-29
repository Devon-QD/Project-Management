"use client";

import { useEffect, useState } from "react";

import { acquireLiveHold } from "@/components/live/live-hold";
import { MentionText } from "@/components/mentions/mention-text";
import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { formatDate } from "@/lib/format";
import {
  generatedNarrativeAction,
  saveReportTextAction,
} from "@/modules/reports/actions";

export function ReportTextEditor({
  runId,
  projectId,
  initialNarrative,
  initialNotes,
  updatedAt,
  updatedBy,
  canEdit,
}: {
  runId: string;
  projectId: string;
  initialNarrative: string;
  initialNotes: string;
  updatedAt: string | null;
  updatedBy: string | null;
  canEdit: boolean;
}) {
  const [narrative, setNarrative] = useState(initialNarrative);
  const [notes, setNotes] = useState(initialNotes);
  const [saved, setSaved] = useState({ narrative: initialNarrative, notes: initialNotes });
  const [stamp, setStamp] = useState({ at: updatedAt, by: updatedBy });
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const dirty = narrative !== saved.narrative || notes !== saved.notes;

  // Editors own narrative/notes locally on a frozen snapshot. Hold live
  // router.refresh() so a mention/notification flush after save does not
  // remount ReportDocument (and flash projects/[id]/loading.tsx).
  useEffect(() => (canEdit ? acquireLiveHold() : undefined), [canEdit]);

  async function save() {
    setPending(true);
    setMsg(null);
    try {
      const res = await saveReportTextAction(runId, { narrative, notes });
      if (res.ok) {
        setSaved({ narrative, notes });
        setStamp({ at: res.text_updated_at, by: res.text_updated_by });
        setMsg("Saved.");
      } else setMsg(res.error);
    } finally {
      setPending(false);
    }
  }

  async function resetGenerated() {
    setPending(true);
    setMsg(null);
    try {
      const res = await generatedNarrativeAction(runId);
      if (res.ok) {
        setNarrative(res.narrative);
        setMsg("Generated text restored; save to keep it.");
      } else setMsg(res.error);
    } finally {
      setPending(false);
    }
  }

  return (
    <div id={`report-text-${runId}`} className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={`narrative-${runId}`}>Assessment</Label>
        {canEdit ? (
          <MentionTextarea
            id={`narrative-${runId}`}
            value={narrative}
            onValueChange={setNarrative}
            projectId={projectId}
            permission="reports.view"
            rows={Math.min(16, Math.max(6, narrative.split("\n").length + 2))}
            placeholder="Assessment — type @ to mention someone"
            className="bg-background leading-relaxed"
          />
        ) : (
          <div id={`narrative-${runId}`} className="border-input border px-2.5 py-2 text-sm leading-relaxed">
            <MentionText text={narrative} />
          </div>
        )}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`notes-${runId}`}>Notes</Label>
        {canEdit ? (
          <MentionTextarea
            id={`notes-${runId}`}
            value={notes}
            onValueChange={setNotes}
            projectId={projectId}
            permission="reports.view"
            placeholder="Add context, decisions or follow-ups — type @ to mention someone…"
            rows={4}
            className="bg-background"
          />
        ) : (
          <div id={`notes-${runId}`} className="border-input text-muted-foreground border px-2.5 py-2 text-sm">
            {notes ? <MentionText text={notes} /> : "No notes."}
          </div>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canEdit ? (
          <>
            <Button type="button" disabled={pending || !dirty} onClick={() => void save()}>
              Save assessment
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => void resetGenerated()}
            >
              Reset to generated
            </Button>
          </>
        ) : (
          <span className="text-muted-foreground text-xs">
            Editing needs the reports.manage permission.
          </span>
        )}
        <span className="text-muted-foreground text-xs" aria-live="polite">
          {msg ??
            (stamp.at
              ? `Last edited by ${stamp.by ?? "—"}, ${formatDate(stamp.at, { withTime: true })} AST`
              : "Generated from project data; edits are saved with this report.")}
          {dirty ? " · Unsaved changes" : ""}
        </span>
      </div>
    </div>
  );
}
