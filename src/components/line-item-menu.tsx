"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type LineItemMenuProps = {
  label: string;
  testId: string;
  canEdit?: boolean;
  onEdit?: () => void;
  canDelete?: boolean;
  onDelete?: () => void;
  deleteDisabled?: boolean;
};

export function LineItemMenu({
  label,
  testId,
  canEdit,
  onEdit,
  canDelete,
  onDelete,
  deleteDisabled,
}: LineItemMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  if (!canEdit && !canDelete) return null;

  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Actions for ${label}`}
            data-testid={testId}
            data-row-action
          />
        }
      >
        <span aria-hidden className="text-base leading-none">
          ⋮
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-36 rounded-none"
        data-testid={`${testId}-content`}
      >
        {canEdit && onEdit ? (
          <DropdownMenuItem
            className="rounded-none"
            data-testid={`${testId}-edit`}
            onClick={() => onEdit()}
          >
            Edit
          </DropdownMenuItem>
        ) : null}
        {canEdit && onEdit && canDelete && onDelete ? (
          <DropdownMenuSeparator />
        ) : null}
        {canDelete && onDelete ? (
          <DropdownMenuItem
            variant="destructive"
            className="rounded-none"
            closeOnClick={false}
            data-testid={`${testId}-delete`}
            disabled={deleteDisabled}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onDelete();
              window.setTimeout(() => setMenuOpen(false), 0);
            }}
          >
            Delete
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
