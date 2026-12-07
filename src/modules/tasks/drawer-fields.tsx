"use client";

import { memo, useState } from "react";

import { MentionTextarea } from "@/components/mentions/mention-textarea";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * Text boxes of the task panel that keep what is being typed to
 * themselves (1.46.0). The panel used to hold the title, description,
 * checklist and overdue-reason text in its own state, so every keystroke
 * redrew the whole panel: timeline, link editors, resources and all.
 * The panel now hears only Save and Cancel.
 */

export const TitleEditForm = memo(function TitleEditForm({
  initial,
  pending,
  onSave,
}: {
  initial: string;
  pending: boolean;
  onSave: (title: string) => void;
}) {
  const [title, setTitle] = useState(initial);
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(title);
      }}
    >
      <Input
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        aria-label="Task title"
        className="rounded-md"
        maxLength={200}
        autoFocus
      />
      <Button type="submit" size="sm" className="rounded-md" disabled={pending}>
        Save
      </Button>
    </form>
  );
});

export const DescriptionEditForm = memo(function DescriptionEditForm({
  initial,
  projectId,
  pending,
  onSave,
  onCancel,
}: {
  initial: string;
  projectId: string;
  pending: boolean;
  onSave: (description: string) => void;
  onCancel: () => void;
}) {
  const [description, setDescription] = useState(initial);
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(description);
      }}
    >
      <MentionTextarea
        value={description}
        onValueChange={setDescription}
        projectId={projectId}
        aria-label="Task description"
        placeholder="Describe the work — type @ to mention someone"
        maxLength={4000}
        className="bg-background"
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" className="rounded-md" disabled={pending}>
          Save
        </Button>
        <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
});

export const ChecklistAdd = memo(function ChecklistAdd({
  onAdd,
}: {
  onAdd: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const add = () => {
    const t = text.trim();
    if (!t) return;
    setText("");
    onAdd(t);
  };
  return (
    <div className="flex gap-2">
      <Input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
        }}
        placeholder="Add item"
        aria-label="New checklist item"
      />
      <Button type="button" size="sm" disabled={!text.trim()} onClick={add}>
        Add
      </Button>
    </div>
  );
});

export const OverdueFlagForm = memo(function OverdueFlagForm({
  pending,
  onSubmit,
  onCancel,
}: {
  pending: boolean;
  onSubmit: (reason: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  return (
    <form
      className="grid gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(reason);
      }}
    >
      <input
        type="text"
        aria-label="Reason for marking overdue"
        required
        maxLength={500}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="e.g. Contractor has not mobilised"
        className="border-input bg-background h-8 rounded-md border px-2 text-sm"
        autoFocus
      />
      <div className="flex gap-2">
        <Button
          type="submit"
          size="sm"
          variant="destructive"
          className="rounded-md"
          disabled={pending || !reason.trim()}
        >
          Mark overdue
        </Button>
        <Button type="button" size="sm" variant="outline" className="rounded-md" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
});
