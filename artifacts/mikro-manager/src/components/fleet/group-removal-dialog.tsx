import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  confirmGroupRemoval,
  previewGroupRemoval,
  type GroupRemovalEffect,
  type GroupRemovalPreview,
  type GroupRemovalReceipt,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const headings = {
  removed: "Removed",
  unresolved: "Kept · group no longer resolves",
  changed: "Kept · may cover different devices",
  retained: "Kept",
};
const outcomes = {
  deleted: "Deleted",
  changed: "Changed",
  missing: "Missing",
  not_deleted: "Not deleted",
};

function Effects({ effects, entry }: { effects: GroupRemovalEffect[]; entry?: string }) {
  return (
    <div className="mt-3 grid gap-3 border-t border-border/70 pt-3 sm:grid-cols-2">
      {(["removed", "unresolved", "changed", "retained"] as const).map((kind) => {
        const list = effects.filter((effect) => effect.effect === kind);
        if (!list.length && !(entry && kind === "removed")) return null;
        return (
          <div key={kind} className="min-w-0">
            <h4 className="mb-1 font-semibold">{headings[kind]}</h4>
            <ul className="space-y-1.5 text-sm">
              {entry && kind === "removed" && <li>{entry}</li>}
              {list.map(({ label, count, examples }) => (
                <li key={label}>
                  {label}: <strong>{count}</strong>
                  {!!examples.length && (
                    <div className="text-xs leading-5 text-muted-foreground">
                      {examples.join(" · ")}
                      {count > examples.length ? ` · +${count - examples.length} more` : ""}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

type Props = { ids: number[]; onClose: () => void; onDeleted: () => void };

export function GroupRemovalDialog({ ids, onClose, onDeleted }: Props) {
  const client = useQueryClient();
  const [plan, setPlan] = useState<GroupRemovalPreview>();
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState<GroupRemovalReceipt>();
  const [done, setDone] = useState(false);
  const busy = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [opener] = useState(() => document.activeElement);
  const overLimit = ids.length > 50;
  const count = `${ids.length} group${ids.length === 1 ? "" : "s"}`;

  useEffect(() => {
    if (overLimit) return;
    const controller = new AbortController();
    previewGroupRemoval({ groupIds: ids }, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (
          data?.groups?.length !== ids.length ||
          data.groups.some((g, i) => g.id !== ids[i] || (g.status === "ready" && !g.revision))
        ) {
          setMessage("Incomplete impact preview. Refresh before deleting.");
          return;
        }
        setPlan(data);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        setMessage(
          error?.status === 403 || error?.status === 401
            ? "Administrator access is required. Nothing was deleted."
            : error?.status === 429
              ? "Too many attempts. Wait a minute, then refresh."
              : "Could not check all related records. Nothing was deleted. Refresh to try again.",
        );
      });
    return () => controller.abort();
  }, [ids, refresh, overLimit]);

  const missing = plan?.groups.filter((g) => g.status === "missing").length ?? 0;

  // Group membership feeds most views, so refresh everything that is showing.
  // Skip the deleted groups' own details, which would only return "not found".
  function refreshViews(deleted: number[]) {
    const gone = new Set(deleted.map((id) => `/api/groups/${id}`));
    void client.invalidateQueries({ predicate: (query) => !gone.has(String(query.queryKey[0])) });
  }

  async function remove() {
    if (!plan || missing || message || busy.current || done) return;
    busy.current = true;
    setSending(true);
    try {
      const result = await confirmGroupRemoval({
        groups: plan.groups.map(({ id, revision }) => ({ id, revision: revision! })),
      });
      if (
        result?.results?.length !== ids.length ||
        result.results.some((r, i) => r.id !== ids[i] || r.status !== "deleted")
      )
        throw new Error("Unconfirmed result");
      setReceipt(result);
      setDone(true);
      onDeleted();
      refreshViews(ids);
    } catch (error) {
      const { status, data } = error as { status?: number; data?: GroupRemovalReceipt };
      if (status === 409) {
        setMessage("A group or a related record changed. Nothing was deleted. Refresh and review again.");
        setReceipt(data);
      } else if (status === 403 || status === 401) {
        setMessage("Administrator access is required. Nothing was deleted.");
      } else if (status === 429) {
        setMessage("Too many attempts. Nothing was deleted. Wait a minute, then refresh.");
      } else {
        setMessage("Deletion could not be confirmed. Check the group list and audit log before trying again.");
      }
      refreshViews([]);
    } finally {
      busy.current = false;
      setSending(false);
      if (list.current) list.current.scrollTop = 0;
    }
  }

  const loading = !overLimit && !plan && !message;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy.current) onClose();
      }}
    >
      <DialogContent
        className={`flex max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-4 rounded-2xl p-4 sm:p-6 ${sending ? "[&>button]:hidden" : ""}`}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancel.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          // This dialog has no trigger of its own to return focus to.
          event.preventDefault();
          if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
        }}
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle aria-live="polite">{done ? `Deleted ${count}` : `Delete ${count}?`}</DialogTitle>
          <DialogDescription>
            {done
              ? "Devices and unselected child groups were kept. Saved references were not reassigned."
              : "Devices and unselected child groups are never deleted."}
          </DialogDescription>
        </DialogHeader>
        {overLimit && <p role="alert">Select up to 50 groups at a time. Nothing was deleted.</p>}
        {loading && (
          <p role="status" className="flex items-center gap-2 py-5 text-sm">
            <Loader2 className="size-4 animate-spin" />
            Checking related records…
          </p>
        )}
        {message && (
          <p role="alert" className="rounded-lg border border-destructive/50 bg-destructive/10 p-3 text-sm">
            {message}
          </p>
        )}
        {!!plan && !message && !done && (
          <div
            role="status"
            className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
          >
            <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
            {missing
              ? `${missing} of ${count} no longer ${missing === 1 ? "exists" : "exist"}. Cancel and change your selection. Nothing will be deleted.`
              : "This cannot be undone. Jobs and schedules skip a deleted group and run on any targets left. Templates and runbooks need new targets. Access and alerts through the group stop."}
          </div>
        )}
        {plan && (
          <div
            ref={list}
            role="region"
            aria-label="Group outcomes"
            tabIndex={0}
            className="min-h-0 space-y-3 overflow-y-auto rounded-xl text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {ids.length > 1 && !done && !message && !!plan.totals.length && (
              <section className="rounded-xl border border-primary/40 bg-primary/5 p-3 [overflow-wrap:anywhere] sm:p-4">
                <h3 className="font-semibold">Whole selection</h3>
                <p className="text-xs text-muted-foreground">Records shared by several groups count once.</p>
                <Effects effects={plan.totals} />
              </section>
            )}
            {plan.groups.map((group) => {
              const result = receipt?.results?.find((r) => r.id === group.id);
              const ready = !message && group.status === "ready";
              const status = result
                ? outcomes[result.status]
                : message
                  ? "Review required"
                  : ready
                    ? "Ready"
                    : "Missing";
              return (
                <section
                  key={group.id}
                  className="rounded-xl border border-border bg-muted/20 p-3 [overflow-wrap:anywhere] sm:p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <h3 className="min-w-0 font-semibold">
                      {group.name || "Group"}
                      {group.smart ? " · Smart" : ""}{" "}
                      <span className="text-muted-foreground">#{group.id}</span>
                    </h3>
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                      {done || ready ? (
                        <CheckCircle2
                          className="size-4 text-emerald-600 dark:text-emerald-400"
                          aria-hidden
                        />
                      ) : (
                        <AlertTriangle className="size-4" aria-hidden />
                      )}
                      {status}
                    </span>
                  </div>
                  {!done && ready && (
                    <Effects
                      effects={group.effects}
                      entry={group.smart ? "Group entry and its Smart Group rules" : "Group entry"}
                    />
                  )}
                </section>
              );
            })}
          </div>
        )}
        <DialogFooter className="mt-0 gap-2 sm:space-x-0">
          <Button ref={cancel} variant="outline" onClick={onClose} disabled={sending}>
            {done ? "Done" : "Cancel"}
          </Button>
          {!done &&
            !loading &&
            !overLimit &&
            (message || missing ? (
              <Button
                className="bg-teal-800 text-white hover:bg-teal-900"
                onClick={() => {
                  setMessage("");
                  setPlan(undefined);
                  setReceipt(undefined);
                  setRefresh((n) => n + 1);
                }}
              >
                <RefreshCw />
                Refresh impact
              </Button>
            ) : (
              <Button
                variant="destructive"
                className="bg-red-700 text-white hover:bg-red-800"
                disabled={sending || !plan}
                onClick={remove}
              >
                {sending ? (
                  <>
                    <Loader2 className="animate-spin" />
                    Deleting…
                  </>
                ) : (
                  <>
                    <Trash2 />
                    Delete {count}
                  </>
                )}
              </Button>
            ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
