import { useState } from "react";
import { Link } from "wouter";
import { GitCompareArrows } from "lucide-react";
import {
  getCompareRunbooksQueryKey,
  useCompareRunbooks,
  type BookVersion,
  type RunbookComparison,
  type RunbookDifference,
  type RunbookSide,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { selectClass } from "../jobs/rollout-settings";
import { muted } from "./shared";

type Choice = Pick<BookVersion, "id" | "version" | "createdAt">;
const badges = {
  added: "Added",
  removed: "Removed",
  modified: "Modified",
  unchanged: "Unchanged",
  unknown: "Unavailable",
};
const changed = (row: RunbookDifference) => row.change !== "unchanged" && row.change !== "unknown";

function Availability({ side }: { side: RunbookSide }) {
  if (side.snapshot && side.source === "current") return null;
  return (
    <p className="border-l-2 border-amber-500 pl-3 text-sm">
      <strong>v{side.version}: </strong>
      {!side.snapshot && "No saved template copy. Missing settings are unavailable. "}
      {side.source === "changed" &&
        "The source template has a newer revision. Preview requires the original revision."}
      {side.source === "unavailable" && "The source template is unavailable or retired. Preview is blocked."}
    </p>
  );
}

function Details({ data, only }: { data: RunbookComparison; only: boolean }) {
  const { rows, from, to } = data;
  const changes = rows.filter(changed);
  const unknown = rows.filter((r) => r.change === "unknown").length;
  const visible = only ? changes : rows;
  const sections = [...new Set(visible.map((r) => r.section))];
  return (
    <>
      <div className="space-y-2" role="status">
        <p className="font-medium">
          {from.id === to.id ? "Same version selected. " : null}
          {changes.length
            ? `${changes.length} ${changes.length === 1 ? "difference" : "differences"}`
            : "No differences in comparable settings."}
          {unknown > 0 && <span className={muted}> · {unknown} unavailable</span>}
        </p>
        <Availability side={from} />
        {from.id !== to.id && <Availability side={to} />}
      </div>
      {sections.map((section) => (
        <section key={section} aria-label={section}>
          <h3 className="rounded-lg bg-muted px-3 py-2 text-sm font-semibold">{section}</h3>
          <ul className="divide-y">
            {visible
              .filter((r) => r.section === section)
              .map((row) => (
                <li
                  key={row.label}
                  className="grid gap-x-4 gap-y-1 px-1 py-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-[1.2fr_1fr_1fr] sm:px-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 sm:flex-col sm:items-start">
                    <span className="font-medium">{row.label}</span>
                    <span
                      className={
                        "text-xs font-semibold " +
                        (changed(row) ? "text-teal-300 [.light_&]:text-teal-800" : "text-muted-foreground")
                      }
                    >
                      {badges[row.change]}
                    </span>
                  </div>
                  <div>
                    <span className="mr-2 text-xs text-muted-foreground sm:block">From v{from.version}</span>
                    {row.before}
                  </div>
                  <div>
                    <span className="mr-2 text-xs text-muted-foreground sm:block">To v{to.version}</span>
                    {row.after}
                  </div>
                </li>
              ))}
          </ul>
        </section>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
        <p className={muted + " min-w-0 flex-1 basis-64"}>
          Opening the form starts no work. Preview, approval and release are still required.
        </p>
        <Button asChild variant="outline">
          <Link href={`/changes?view=Library&preview=${to.id}`}>Open preview for v{to.version}</Link>
        </Button>
      </div>
    </>
  );
}

// Deliberately receive only version metadata, not the editor's configuration
// or the job template cache. Closing the dialog unmounts the scoped query.
function Comparison({ versions }: { versions: Choice[] }) {
  const { user } = useAuth();
  const [from, setFrom] = useState(versions[1]?.id ?? versions[0].id);
  const [to, setTo] = useState(versions[0].id);
  const [only, setOnly] = useState(true);
  const params = { from, to };
  const valid = !!user && [from, to].every((id) => versions.some((v) => v.id === id));
  const query = useCompareRunbooks(params, {
    query: {
      queryKey: [...getCompareRunbooksQueryKey(params), user?.id, user?.role, user?.accessRevision],
      enabled: valid,
      staleTime: 0,
      gcTime: 0,
      retry: false,
      refetchOnMount: "always",
    },
  });
  const picker = (title: string, id: number, select: (value: number) => void) => (
    <label className="min-w-0 space-y-1 text-sm font-medium">
      {title}
      <select value={id} onChange={(e) => select(Number(e.target.value))} className={selectClass}>
        {versions.map((v) => (
          <option key={v.id} value={v.id}>
            v{v.version} · {new Date(v.createdAt).toLocaleDateString()}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        {picker("From version", from, setFrom)}
        {picker("To version", to, setTo)}
      </div>
      <label className="flex min-h-9 w-fit cursor-pointer items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4 accent-primary"
          checked={only}
          onChange={(e) => setOnly(e.target.checked)}
        />
        Changes only
      </label>
      {!valid || query.isError ? (
        <div role="alert" className="space-y-2">
          <p>
            Comparison unavailable. Choose two versions of this runbook or refresh the library to check your
            access.
          </p>
          {valid && (
            <Button size="sm" variant="outline" onClick={() => query.refetch()}>
              Retry
            </Button>
          )}
        </div>
      ) : !query.data || query.data.from.id !== from || query.data.to.id !== to ? (
        <p role="status">Loading saved versions…</p>
      ) : (
        <Details data={query.data} only={only} />
      )}
    </>
  );
}

export function CompareVersions({ versions }: { versions: Choice[] }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <GitCompareArrows className="size-4" aria-hidden />
          Compare versions
        </Button>
      </DialogTrigger>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-3xl grid-cols-1 rounded-2xl p-4 sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>Compare versions</DialogTitle>
          <DialogDescription>
            Saved settings only. Scripts, input values and validation text are excluded. No devices are
            contacted.
          </DialogDescription>
        </DialogHeader>
        <Comparison versions={versions} />
      </DialogContent>
    </Dialog>
  );
}
