"use client";

import { useState } from "react";
import { CheckIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type PackageView = "basic" | "advanced";

type PackageCardMenuProps = {
  packageTitle: string;
  view: PackageView;
  onViewChange: (view: PackageView) => void;
  canDelete: boolean;
  deleteDisabled?: boolean;
  onDelete: () => void;
};

export function PackageCardMenu({
  packageTitle,
  view,
  onViewChange,
  canDelete,
  deleteDisabled,
  onDelete,
}: PackageCardMenuProps) {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label={`Actions for ${packageTitle}`}
            data-testid="package-card-menu"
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
        data-testid="package-card-menu-content"
      >
        <DropdownMenuGroup
          aria-label="Package view"
          data-testid="package-view-toggle"
        >
          {(
            [
              ["basic", "Basic"],
              ["advanced", "Advanced"],
            ] as const
          ).map(([mode, label]) => (
            <DropdownMenuItem
              key={mode}
              className="rounded-none"
              data-testid={`package-view-${mode}`}
              onClick={() => onViewChange(mode)}
            >
              {label}
              {view === mode ? (
                <CheckIcon className="ml-auto size-4" aria-hidden />
              ) : null}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>
        {canDelete ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              className="rounded-none"
              closeOnClick={false}
              data-testid="delete-package"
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
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
