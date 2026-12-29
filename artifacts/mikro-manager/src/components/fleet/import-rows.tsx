import { useMemo, useState } from "react";
import type { ImportRouterResultStatus as Status, ImportRoutersResponse } from "@workspace/api-client-react";
import type { Sheet } from "@/lib/device-import-file";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const labels: Record<Status, string> = {
  new: "New",
  invalid: "Invalid",
  duplicate: "Repeated",
  existing: "In inventory",
  name_conflict: "Name conflict",
  created: "Created",
  error: "Failed",
};
const pagesize = 25;

export function ImportRows({
  report,
  sheet,
  finished,
  selected,
  setSelected,
  disabled,
}: {
  report: ImportRoutersResponse;
  sheet: Sheet;
  finished: boolean;
  selected: Set<number>;
  setSelected: (selection: Set<number>) => void;
  disabled: boolean;
}) {
  const [filter, setFilter] = useState<Status | "all">("all");
  const [page, setPage] = useState(0);
  const { counts, allNew } = useMemo(() => {
    const counts = new Map<Status, number>();
    const allNew = new Set<number>();
    for (const r of report.results) {
      counts.set(r.status, (counts.get(r.status) ?? 0) + 1);
      if (r.status === "new") allNew.add(r.sourceRow);
    }
    return { counts, allNew };
  }, [report]);
  const filtered = filter === "all" ? report.results : report.results.filter((r) => r.status === filter);
  const pages = Math.ceil(filtered.length / pagesize);
  const filters: (Status | "all")[] = [
    "all",
    ...(Object.keys(labels) as Status[]).filter((status) => counts.has(status)),
  ];
  return (
    <div className="min-w-0 space-y-3">
      {!finished && (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer py-1">Column mapping ({sheet.mapping.length})</summary>
          <p className="pt-1">{sheet.mapping.join(" · ")}</p>
        </details>
      )}
      <div role="group" aria-label="Filter rows" className="flex flex-wrap gap-1.5">
        {filters.map((key) => (
          <button
            type="button"
            key={key}
            disabled={disabled}
            aria-pressed={filter === key}
            className={cn(
              "rounded-lg border px-2.5 py-2 text-xs font-medium hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
              filter === key
                ? "border-primary bg-primary/10 text-foreground"
                : "border-border text-muted-foreground",
            )}
            onClick={() => {
              setFilter(key);
              setPage(0);
            }}
          >
            {key === "all" ? "All" : labels[key]}{" "}
            <span className="ml-1 tabular-nums text-foreground">
              {key === "all" ? report.total : counts.get(key)}
            </span>
          </button>
        ))}
      </div>
      {!finished && allNew.size > 0 && (
        <div className="flex items-center justify-between gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || selected.size === allNew.size}
            onClick={() => setSelected(new Set(allNew))}
          >
            Select all new
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={disabled || !selected.size}
            onClick={() => setSelected(new Set())}
          >
            Clear selection
          </Button>
        </div>
      )}
      {!finished && !allNew.size && (
        <p role="status" className="text-sm">
          No new devices. Correct the file and compare again.
        </p>
      )}
      <ul
        key={`${filter}-${page}`}
        aria-label="Spreadsheet rows"
        tabIndex={0}
        className="max-h-[38dvh] divide-y overflow-y-auto rounded-xl border focus-visible:ring-2 focus-visible:ring-ring"
      >
        {filtered.slice(page * pagesize, (page + 1) * pagesize).map(({ index, status, sourceRow, error }) => {
          const row = sheet.rows[index];
          const checked = selected.has(sourceRow);
          const ready = status === "new";
          return (
            <li
              key={sourceRow}
              className={cn(
                "grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-1 px-3 py-3 text-sm sm:grid-cols-[6rem_1fr_1.1fr]",
                checked && "bg-primary/5",
              )}
            >
              <div className="flex min-h-5 items-center gap-2 text-xs text-muted-foreground">
                {!finished && (
                  <input
                    type="checkbox"
                    className="h-4 w-4 accent-primary"
                    aria-label={`Select row ${sourceRow}`}
                    disabled={disabled || !ready}
                    checked={checked}
                    onChange={() => {
                      const next = new Set(selected);
                      if (checked) next.delete(sourceRow);
                      else next.add(sourceRow);
                      setSelected(next);
                    }}
                  />
                )}
                Row {sourceRow}
              </div>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="font-medium">{row.name || "Missing name"}</p>
                <p className="font-mono text-xs text-muted-foreground">
                  {row.ipAddress || "Missing address"} · {row.sshPort || 22}
                </p>
              </div>
              <div className="col-start-2 sm:col-start-auto">
                <p
                  className={cn(
                    "font-medium",
                    (ready || status === "created") && "text-emerald-400 [.light_&]:text-emerald-800",
                  )}
                >
                  {labels[status]}
                </p>
                {error && <p className="text-xs leading-relaxed text-muted-foreground">{error}</p>}
              </div>
            </li>
          );
        })}
      </ul>
      {pages > 1 && (
        <div className="flex items-center justify-between gap-1">
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || page === 0}
            onClick={() => setPage(page - 1)}
          >
            Previous
          </Button>
          <span role="status" className="text-xs">
            Page {page + 1} of {pages}
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={disabled || page === pages - 1}
            onClick={() => setPage(page + 1)}
          >
            Next
          </Button>
        </div>
      )}
    </div>
  );
}
