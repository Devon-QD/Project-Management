"use client";

import { Bookmark } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export type SavedView = {
  id: string;
  name: string;
  shared?: boolean;
};

type SavedViewPickerProps = {
  views: SavedView[];
  activeId?: string | null;
  onSelect: (view: SavedView) => void;
  onSaveCurrent?: () => void;
};

export function SavedViewPicker({
  views,
  activeId,
  onSelect,
  onSaveCurrent,
}: SavedViewPickerProps) {
  const active = views.find((v) => v.id === activeId);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button type="button" variant="outline" className="gap-2">
            <Bookmark className="size-4" aria-hidden />
            {active?.name ?? "Saved views"}
          </Button>
        }
      />
      <DropdownMenuContent align="start" className="min-w-48">
        <DropdownMenuLabel>Saved views</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {views.length === 0 ? (
          <DropdownMenuItem disabled>No saved views</DropdownMenuItem>
        ) : (
          views.map((view) => (
            <DropdownMenuItem key={view.id} onClick={() => onSelect(view)}>
              {view.name}
              {view.shared ? (
                <span className="text-muted-foreground ml-auto text-[10px]">
                  Shared
                </span>
              ) : null}
            </DropdownMenuItem>
          ))
        )}
        {onSaveCurrent ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={onSaveCurrent}>
              Save current view
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
