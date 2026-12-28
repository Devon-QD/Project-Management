/** How to read and use the chart, shown beside its colour key. */
export function ScheduleHelp({ canEdit }: { canEdit: boolean }) {
  return (
    <div className="space-y-1.5 text-sm" data-testid="schedule-help">
      <p>Hover a bar for details; click it to open the task. Links between tasks set the critical path (★).</p>
      {canEdit ? (
        <p>
          Drag a bar to move it, or drag one end to change only the start or finish. Each change asks
          for a reason.
        </p>
      ) : null}
      <p>Click a number under the chart to show just those tasks.</p>
    </div>
  );
}
