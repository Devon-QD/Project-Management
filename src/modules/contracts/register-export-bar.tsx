"use client";

export function RegisterExportBar({ projectId }: { projectId: string }) {
  const kinds = [
    ["claims", "Claims CSV"],
    ["notices", "Notices CSV"],
    ["variations", "Variations CSV"],
    ["certificates", "Certificates CSV"],
    ["securities", "Securities CSV"],
    ["eot", "EOT CSV"],
  ] as const;

  return (
    <div className="flex flex-wrap gap-2 text-xs">
      {kinds.map(([kind, label]) => (
        <a
          key={kind}
          className="border px-2 py-1 hover:bg-muted"
          href={`/api/contracts/registers/csv?projectId=${encodeURIComponent(projectId)}&kind=${kind}`}
        >
          {label}
        </a>
      ))}
      <a
        className="border px-2 py-1 hover:bg-muted"
        href={`/projects/${projectId}/contract/print`}
        target="_blank"
        rel="noreferrer"
      >
        Print / PDF
      </a>
    </div>
  );
}
