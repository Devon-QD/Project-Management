"use client";

import {
  flexRender,
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
} from "@tanstack/react-table";

import { floatSurfaceClass } from "@/components/ui/card";
import { cn } from "@/lib/utils";

import {
  dataTableClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";

export {
  dataListEmptyClass,
  dataListRowClass,
  dataTableClass,
  dataTableCompactClass,
  dataTableEmptyClass,
  dataTableHeadClass,
  dataTableRowClass,
  dataTableTdClass,
  dataTableThClass,
} from "@/components/data-table-styles";

type DataTableProps<TData> = {
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  className?: string;
  emptyMessage?: string;
};

export function DataTable<TData>({
  columns,
  data,
  className,
  emptyMessage = "No rows",
}: DataTableProps<TData>) {
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <div className={cn(floatSurfaceClass, "overflow-hidden", className)}>
      <div className="overflow-x-auto">
        <table className={dataTableClass}>
          <thead className={dataTableHeadClass}>
            {table.getHeaderGroups().map((hg) => (
              <tr key={hg.id}>
                {hg.headers.map((header) => (
                  <th key={header.id} className={dataTableThClass}>
                    {header.isPlaceholder
                      ? null
                      : flexRender(
                          header.column.columnDef.header,
                          header.getContext()
                        )}
                  </th>
                ))}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.length === 0 ? (
              <tr>
                <td colSpan={columns.length} className={dataTableEmptyClass}>
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              table.getRowModel().rows.map((row) => (
                <tr key={row.id} className={dataTableRowClass}>
                  {row.getVisibleCells().map((cell) => (
                    <td key={cell.id} className={dataTableTdClass}>
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext()
                      )}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
