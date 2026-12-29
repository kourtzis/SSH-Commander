import { useState } from "react";
import {
  getGetBaselineHistoryQueryKey,
  getCompareBaselinesQueryKey,
  getGetBaselineEvidenceQueryKey,
  useCompareBaselines,
  useGetBaselineEvidence,
  useGetBaselineHistory,
  type BaselineRevision,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ChangeSummary } from "./baseline-editor";

const utc = (value: string) =>
  new Date(value)
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d+Z$/, " UTC");
const privateRead = { retry: false, refetchOnMount: "always" as const, gcTime: 0 };

function Pager({ page, more, setPage }: { page: number; more: boolean; setPage: (p: number) => void }) {
  if (page === 1 && !more) return null;
  return (
    <div className="flex justify-between items-center gap-2 text-sm">
      <Button variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>
        Previous
      </Button>
      <span>Page {page}</span>
      <Button variant="outline" disabled={!more} onClick={() => setPage(page + 1)}>
        Next
      </Button>
    </div>
  );
}
function Evidence({ baselineId, revision }: { baselineId: number; revision: number }) {
  const [page, setPage] = useState(1);
  const q = { baselineId, revision, page };
  const results = useGetBaselineEvidence(q, {
    query: { ...privateRead, queryKey: getGetBaselineEvidenceQueryKey(q) },
  });
  if (results.isError) return <p role="alert">Recorded evidence unavailable.</p>;
  if (!results.data || !results.isFetchedAfterMount) return <p role="status">Checking recorded results…</p>;
  return (
    <div className="space-y-3 rounded-lg bg-muted/30 p-3 text-sm">
      <h4 className="font-medium">
        {revision ? `Revision ${revision}` : "Revision unknown · before tracking"} · Last result per device
      </h4>
      {results.data.items.length === 0 ? (
        <p>No checks recorded.</p>
      ) : (
        <ul className="divide-y">
          {results.data.items.map((row) => (
            <li key={row.id} className="py-2 space-y-1">
              <p>
                <strong>{row.routerName}</strong> ·{" "}
                {row.inSync ? "In sync" : `Drifted · +${row.addedLines} −${row.removedLines}`}
              </p>
              <p className="text-xs text-muted-foreground">
                {utc(row.checkedAt)} · {row.backupId ? `Backup #${row.backupId}` : "Backup unknown"}
              </p>
              {row.diff && (
                <details>
                  <summary className="cursor-pointer">View Diff · values hidden</summary>
                  <p className="my-2 text-xs">− Baseline · + Device. Unknown settings are masked.</p>
                  <pre className="text-xs whitespace-pre-wrap">{row.diff}</pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      <Pager page={page} more={results.data.hasMore} setPage={setPage} />
    </div>
  );
}

function Comparison({ row }: { row: BaselineRevision }) {
  const [from, setFrom] = useState(row.revision - 1);
  const [value, setValue] = useState(String(from));
  const q = { baselineId: row.baselineId, from, to: row.revision };
  const result = useCompareBaselines(q, {
    query: { ...privateRead, queryKey: getCompareBaselinesQueryKey(q) },
  });
  return (
    <div className="space-y-3 text-sm">
      {row.revision > 2 && (
        <form
          className="flex flex-wrap gap-2 items-end"
          onSubmit={(e) => {
            e.preventDefault();
            setFrom(Number(value));
          }}
        >
          <label>
            Earlier revision
            <Input
              type="number"
              className="w-28 mt-1"
              min={1}
              max={row.revision - 1}
              required
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          <Button variant="outline" type="submit">
            Compare to revision {row.revision}
          </Button>
        </form>
      )}
      {result.isError ? (
        <p role="alert">Comparison unavailable. One or both saved definitions could not be verified.</p>
      ) : !result.data || !result.isFetchedAfterMount ? (
        <p role="status">Comparing revisions…</p>
      ) : (
        <ChangeSummary value={result.data} />
      )}
    </div>
  );
}

function Entry({ row }: { row: BaselineRevision }) {
  const [panel, setPanel] = useState("");
  function toggle(id: string, label: string) {
    return (
      <Button
        variant="outline"
        size="sm"
        aria-expanded={panel === id}
        onClick={() => setPanel(panel === id ? "" : id)}
      >
        {label}
      </Button>
    );
  }
  return (
    <li className="space-y-3 border rounded-xl p-4 break-words text-sm">
      <div className="flex flex-wrap gap-x-3 gap-y-1 justify-between items-baseline">
        <h3 className="font-semibold text-base">
          {row.name} · Revision {row.revision}
        </h3>
        <span className="text-muted-foreground text-xs">{utc(row.changedAt)}</span>
      </div>
      <p className="text-muted-foreground">
        Baseline #{row.baselineId} · {row.groupName} #{row.groupId} · {row.ruleCount} ignore rules ·{" "}
        {row.authorId ? `Account #${row.authorId}` : "Author unknown"}
      </p>
      <p>
        <strong>{row.changes.join(", ")}</strong> ·{" "}
        {row.reason ?? "Already present at upgrade. Earlier edits and reason unknown."}
      </p>
      {row.retiredAt && (
        <p className="border-l-2 pl-3 border-amber-500">
          Retired {utc(row.retiredAt)} · Account #{row.retiredBy} · {row.retirementReason}
        </p>
      )}
      <div className="flex gap-2 flex-wrap">
        {row.revision > 1 && toggle("compare", "Compare revisions")}
        {toggle("evidence", "View results")}
        {row.hasUnknown && toggle("unknown", "Revision unknown")}
      </div>
      {panel === "compare" && <Comparison row={row} />}
      {(panel === "evidence" || panel === "unknown") && (
        <Evidence key={panel} baselineId={row.baselineId} revision={panel === "unknown" ? 0 : row.revision} />
      )}
    </li>
  );
}

export function BaselineHistory({ baselineId, close }: { baselineId?: number; close: () => void }) {
  const [page, setPage] = useState(1);
  const q = { baselineId, page };
  const history = useGetBaselineHistory(q, {
    query: { ...privateRead, queryKey: getGetBaselineHistoryQueryKey(q) },
  });
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="w-[calc(100%-1.5rem)] max-w-3xl p-4 sm:p-6 flex flex-col max-h-[90dvh] overflow-hidden">
        <DialogHeader className="text-left pr-6">
          <DialogTitle>Revision history</DialogTitle>
          <DialogDescription>
            {baselineId ? `Baseline #${baselineId}` : "All baselines, including retired ones"} · Recorded
            results are historical, not a new check.
          </DialogDescription>
        </DialogHeader>
        {history.isError ? (
          <p role="alert">
            History unavailable.{" "}
            <Button variant="outline" onClick={() => history.refetch()}>
              Retry
            </Button>
          </p>
        ) : !history.data || !history.isFetchedAfterMount ? (
          <p role="status">Loading history…</p>
        ) : (
          <>
            {history.data.items.length === 0 ? (
              <p>No revisions recorded.</p>
            ) : (
              <ol key={page} className="space-y-3 min-h-0 overflow-y-auto px-1 py-1">
                {history.data.items.map((row) => (
                  <Entry key={`${row.baselineId}:${row.revision}`} row={row} />
                ))}
              </ol>
            )}
            <Pager page={page} more={history.data.hasMore} setPage={setPage} />
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
