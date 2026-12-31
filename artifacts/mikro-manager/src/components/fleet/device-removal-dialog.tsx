import { useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "wouter";
import {
  confirmDeviceRemoval,
  previewDeviceRemoval,
  getListRoutersQueryKey,
  type DeviceRemovalPreview,
  type DeviceRemovalTarget,
  type DeviceRemovalReceipt,
  type Router,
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
  blocked: "Blocking removal",
  removed: "Deleted with this device",
  review: "Kept · review targets",
  retained: "History kept",
};

function Consequences({ device }: { device: DeviceRemovalTarget }) {
  if (device.status === "missing") return <p>This device is no longer in inventory.</p>;
  return (
    <div className="mt-3 grid gap-3 border-t border-border/70 pt-3 sm:grid-cols-2">
      {(["blocked", "removed", "review", "retained"] as const).map((kind) => {
        const list = device.effects.filter((effect) => effect.effect === kind);
        if (!list.length && kind !== "removed") return null;
        return (
          <div key={kind} className={kind === "blocked" ? "sm:col-span-2" : "min-w-0"}>
            <h4 className="mb-1 font-semibold">{headings[kind]}</h4>
            <ul className="space-y-1.5 text-sm">
              {kind === "removed" && <li>Inventory entry and inline settings</li>}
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

type Props = { ids: number[]; onClose: () => void; onRemoved: () => void };

export function DeviceRemovalDialog({ ids, onClose, onRemoved }: Props) {
  const client = useQueryClient();
  const [plan, setPlan] = useState<DeviceRemovalPreview>();
  const [refresh, setRefresh] = useState(0);
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [receipt, setReceipt] = useState<DeviceRemovalReceipt>();
  const [done, setDone] = useState(false);
  const busy = useRef(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const overLimit = ids.length > 50;
  const count = `${ids.length} device${ids.length === 1 ? "" : "s"}`;

  useEffect(() => {
    if (overLimit) return;
    const controller = new AbortController();
    previewDeviceRemoval({ routerIds: ids }, { signal: controller.signal })
      .then((data) => {
        if (controller.signal.aborted) return;
        if (
          !data?.revision ||
          data.devices?.length !== ids.length ||
          data.devices.some((d, i) => d.id !== ids[i])
        ) {
          setMessage("Incomplete impact preview. Refresh before deleting.");
          return;
        }
        setPlan(data);
        if (list.current) list.current.scrollTop = 0;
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

  const blocked = plan?.devices.filter((d) => d.status !== "ready").length ?? 0;
  const refreshInventory = () =>
    client.invalidateQueries({
      predicate: (query) =>
        /^\/api\/(routers|groups|fleet|orchestration|governance|jobs|schedules|audit)(\/|$)/.test(
          String(query.queryKey[0]),
        ),
    });

  async function remove() {
    if (!plan || blocked || message || busy.current || done) return;
    busy.current = true;
    setSending(true);
    try {
      const result = await confirmDeviceRemoval({ routerIds: ids, revision: plan.revision });
      if (
        result?.results?.length !== ids.length ||
        result.results.some((r, i) => r.id !== ids[i] || r.status !== "deleted")
      )
        throw new Error("Unconfirmed result");
      setReceipt(result);
      setDone(true);
      onRemoved();
      const gone = new Set(ids);
      client.setQueryData<Router[]>(getListRoutersQueryKey(), (old) => old?.filter((d) => !gone.has(d.id)));
      void refreshInventory();
    } catch (error) {
      const { status, data } = error as { status?: number; data?: DeviceRemovalReceipt };
      if (status === 409) {
        setMessage(
          "The devices, related records or active work changed. Nothing was deleted. Refresh and review again.",
        );
        setReceipt(data);
      } else if (status === 403 || status === 401) {
        setMessage("Administrator access is required. Nothing was deleted.");
      } else if (status === 429) {
        setMessage("Too many attempts. Nothing was deleted. Wait a minute, then refresh.");
      } else {
        setMessage("Deletion could not be confirmed. Check the inventory and audit log before trying again.");
      }
      void refreshInventory();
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
      >
        <DialogHeader className="pr-6 text-left">
          <DialogTitle aria-live="polite">{done ? `Deleted ${count}` : `Delete ${count}?`}</DialogTitle>
          <DialogDescription>
            {done
              ? "The inventory was updated. Retained records were not reassigned."
              : "No device commands will run. Monitoring counts are a snapshot. Deletion includes readings collected during review."}
          </DialogDescription>
        </DialogHeader>
        {overLimit && <p role="alert">Select up to 50 devices at a time. Nothing was deleted.</p>}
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
            {blocked
              ? `Deletion blocked for ${blocked} of ${ids.length}. Resolve the blockers or change your selection. Nothing will be deleted.`
              : "This cannot be undone. Groups and shared credentials stay. Saved IDs may stop resolving, and group jobs may target fewer devices."}
          </div>
        )}
        {plan && (
          <div
            ref={list}
            role="region"
            aria-label="Device outcomes"
            tabIndex={0}
            className="min-h-0 space-y-3 overflow-y-auto rounded-xl text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {plan.devices.map((device) => {
              const result = receipt?.results?.find((r) => r.id === device.id);
              const status = done
                ? "Deleted"
                : message
                  ? result?.status === "blocked"
                    ? "Blocked"
                    : result?.status === "missing"
                      ? "Missing"
                      : result?.status === "not_deleted"
                        ? "Not deleted"
                        : "Review required"
                  : device.status === "ready"
                    ? "Ready"
                    : device.status === "missing"
                      ? "Missing"
                      : "Blocked";
              return (
                <section
                  key={device.id}
                  className="rounded-xl border border-border bg-muted/20 p-3 [overflow-wrap:anywhere] sm:p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-semibold">
                        {device.name || "Device"} <span className="text-muted-foreground">#{device.id}</span>
                      </h3>
                      <span className="font-mono text-xs text-muted-foreground">{device.address}</span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium">
                      {done || status === "Ready" ? (
                        <CheckCircle2 className="size-4 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <AlertTriangle className="size-4" />
                      )}
                      {status}
                    </span>
                  </div>
                  {!done && !message && <Consequences device={device} />}
                </section>
              );
            })}
          </div>
        )}
        <DialogFooter className="mt-0 gap-2 sm:space-x-0">
          <Button ref={cancel} variant="outline" onClick={onClose} disabled={sending}>
            {done ? "Done" : "Cancel"}
          </Button>
          {done && (
            <Button asChild variant="outline">
              <Link href="/scheduler/targets">Check saved targets</Link>
            </Button>
          )}
          {!done &&
            !loading &&
            !overLimit &&
            (message || blocked ? (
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
