"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { ConfirmDialog } from "@/components/confirm-dialog";
import {
  dataTableCompactClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";
import { HealthBadge } from "@/components/health-badge";
import { ProgressFill, healthTone, kpiHealthToKey } from "@/components/progress-fill";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { deleteMasterAction } from "@/modules/schedule/master-actions";

export type MastersListRow = {
  id: string;
  name: string;
  description: string;
  memberCount: number;
  members: { id: string; code: string; name: string }[];
  health: string;
  pctComplete: number;
  taskCount: number;
};

export function MastersList({
  rows,
  canManage,
}: {
  rows: MastersListRow[];
  canManage: boolean;
}) {
  const router = useRouter();

  return (
    <Card dense className="overflow-x-auto p-0">
      <table className={dataTableCompactClass} data-testid="masters-table">
        <thead className={dataTableHeadClass}>
          <tr>
            <th className={dataTableThClass}>Name</th>
            <th className={dataTableThClass}>Projects</th>
            <th className={dataTableThClass}>Health</th>
            <th className={dataTableThClass}>Progress</th>
            {canManage ? (
              <th className={`${dataTableThClass} w-10`}>
                <span className="sr-only">Actions</span>
              </th>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td
                className={dataTableEmptyClass}
                colSpan={canManage ? 5 : 4}
              >
                No master schedules. Create one to view live projects on a
                shared Gantt — tasks stay on each project.
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const health = kpiHealthToKey(row.health);
              return (
                <tr
                  key={row.id}
                  className={`${dataTableRowClass} cursor-pointer`}
                  data-testid={`master-row-${row.id}`}
                  onClick={() => router.push(`/masters/${row.id}`)}
                >
                  <td className={dataTableTdClass}>
                    <Link
                      href={`/masters/${row.id}`}
                      className="font-medium hover:underline"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {row.name}
                    </Link>
                    {row.description ? (
                      <p className="text-muted-foreground mt-0.5 text-xs">
                        {row.description}
                      </p>
                    ) : null}
                  </td>
                  <td className={dataTableTdClass}>
                    {row.memberCount === 0
                      ? "None"
                      : row.members
                          .map((m) => m.code)
                          .slice(0, 4)
                          .join(", ") +
                        (row.memberCount > 4
                          ? ` +${row.memberCount - 4}`
                          : "")}
                  </td>
                  <td className={dataTableTdClass}>
                    <HealthBadge health={health} />
                  </td>
                  <td className={dataTableTdClass}>
                    {row.taskCount === 0 ? (
                      <span className="text-muted-foreground text-sm">—</span>
                    ) : (
                      <ProgressFill
                        value={row.pctComplete}
                        layout="inline"
                        tone={healthTone(health)}
                        label={`${row.name} progress`}
                      />
                    )}
                  </td>
                  {canManage ? (
                    <td
                      className={dataTableTdClass}
                      onClick={(e) => e.stopPropagation()}
                    >
                      <MasterRowMenu id={row.id} name={row.name} />
                    </td>
                  ) : null}
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </Card>
  );
}

function MasterRowMenu({ id, name }: { id: string; name: string }) {
  const router = useRouter();
  const [menuOpen, setMenuOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onConfirm() {
    setError(null);
    startTransition(async () => {
      const result = await deleteMasterAction(id);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setConfirmOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Actions for ${name}`}
              data-testid="master-row-menu"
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
        >
          <DropdownMenuItem
            render={<Link href={`/masters/${id}/edit`} />}
            className="rounded-none"
          >
            Edit members
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            className="text-destructive rounded-none"
            onClick={() => {
              setMenuOpen(false);
              setConfirmOpen(true);
            }}
          >
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Delete ${name}?`}
        description="Removes this master view only. Member projects and their tasks stay."
        confirmLabel="Delete master"
        destructive
        loading={pending}
        onConfirm={onConfirm}
      >
        {error ? (
          <p className="text-destructive text-sm" role="alert">
            {error}
          </p>
        ) : null}
      </ConfirmDialog>
    </>
  );
}
