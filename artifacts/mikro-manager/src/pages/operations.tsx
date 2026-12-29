import { useEffect, useState } from "react";
import { Link, useSearch } from "wouter";
import { ClipboardList, Download, RefreshCw, ShieldAlert } from "lucide-react";
import {
  useInspectOperations,
  getInspectOperationsQueryKey,
  manageOperations,
  getSupportBundle,
  type OperationsPage,
  type OperationsAction,
  type ManageOperations200,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { QueueBottlenecks } from "@/components/queue-bottlenecks";
import { Handover } from "./handover";
const panel = "rounded-xl border bg-card p-4 space-y-4 min-w-0";
const muted = "text-sm text-muted-foreground";
export default function Operations() {
  const { user } = useAuth();
  const search = useSearch();
  const params = new URLSearchParams(search);
  if (user?.role !== "admin") return <p>Administrator access required.</p>;
  const scope = `${user.id}:${user.accessRevision}`;
  // A queue failure must not block access to the other handover sections.
  if (params.get("view") === "handover") return <Handover key={scope} viewer={user.id} />;
  const reason = params.get("reason") ?? "";
  return <Console key={`${scope}:${search}`} viewer={user.id}
    initialReason={/^(?:[a-z-]{1,20}|(?:busy|group):[1-9]\d{0,9})$/.test(reason) ? reason : undefined}
    interrupted={params.get("state") === "interrupted"} />;
}
function Console({ viewer, initialReason, interrupted }: { viewer: number; initialReason?: string; interrupted: boolean }) {
  const [state, filter] = useState(interrupted && !initialReason ? "interrupted" : "all"),
    [reason, setReason] = useState(initialReason),
    [page, go] = useState(1),
    [view, setView] = useState("Queue"),
    [status, report] = useState(""),
    [busy, setBusy] = useState(false);
  const params = { state, page, reason },
    query = useInspectOperations(params, {
      query: {
        queryKey: [...getInspectOperationsQueryKey(params), viewer],
        refetchInterval: 6000,
        // A drained queue can return page 1 under a page-2 key. Never use
        // that old redirect if the queue has grown again.
        gcTime: 0,
        staleTime: 0,
        retry: false,
      },
    });
  const denied = [401, 403].includes((query.error as { status?: number } | null)?.status ?? 0);
  const data = denied ? undefined : query.data;
  useEffect(() => {
    if (query.isSuccess && !query.isFetching && data?.page && page !== data.page) go(data.page);
  }, [page, data?.page, query.isFetching, query.isSuccess]);
  const select = (value: string, key?: string) => {
    setReason(key);
    filter(value);
    go(1);
    setView("Queue");
  };
  async function save(payload: OperationsAction) {
    setBusy(true);
    report("");
    try {
      const result = await manageOperations(payload);
      if (payload.action !== "preview") {
        await query.refetch();
        report(
          payload.action === "apply"
            ? `Archived ${result.archive}, deleted ${result.purge}.`
            : "Changes saved.",
        );
      }
      return result;
    } catch {
      report("Could not save. Check the current state and preview your changes again.");
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    try {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([JSON.stringify(await getSupportBundle(), null, 2)], { type: "application/json" }),
      );
      link.download = "ssh-commander-support.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch {
      report("Support download failed. Try again.");
    }
  }
  const reportLink = <Button asChild variant="outline">
    <Link href="/admin/operations?view=handover"><ClipboardList aria-hidden className="size-4" />Shift handover</Link>
  </Button>;
  if (!data)
    return (
      <div role="status">
        {query.isError
          ? "Cannot load operations. Check the database and your administrator session."
          : "Loading operations…"}{" "}
        {query.isError && <Button onClick={() => query.refetch()}>Retry</Button>}
        {query.isError && !denied && reportLink}
      </div>
    );
  const info = data.status;
  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-10">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Operations</h1>
          <p className={muted}>
            Fleet work and server health · updated {new Date(info.generatedAt).toLocaleTimeString()}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {reportLink}
          <Button variant="outline" onClick={download}>
            <Download className="size-4" />
            Download support summary
          </Button>
        </div>
      </header>
      {query.isError && <p role="alert">Refresh failed. Showing the last known state.</p>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {[
          ["Worker", info.worker],
          ["Scheduler", info.scheduler],
          ["Database", `${info.database} · ${info.databaseMiB} MiB`],
          ["App storage", info.freeMiB < 0 ? "Unavailable" : `${info.freeMiB.toLocaleString()} MiB free`],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border bg-card p-3">
            <div className={muted}>{label}</div>
            <div className="mt-1 font-semibold">{value}</div>
          </div>
        ))}
      </div>
      <p className={muted}>
        Support downloads contain only health indicators, timestamps, storage sizes and queue totals.
      </p>
      {data.limits.paused && (
        <p role="status" className="rounded-lg border p-3">
          Queue paused. Active work will finish. Resume in Limits.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {["Queue", "Limits", "Retention"].map((v) => (
          <Button
            key={v}
            variant={view === v ? "default" : "outline"}
            aria-pressed={view === v}
            onClick={() => {
              report("");
              setView(v);
            }}
          >
            {v}
          </Button>
        ))}
      </div>
      <div role="status" aria-live="polite" className="text-sm">
        {status}
      </div>
      {view === "Queue" ? (
        <section className={panel} aria-label="Device queue">
          <QueueBottlenecks
            data={data}
            reason={reason}
            select={(key) => select("all", key)}
            failed={query.isError}
            updated={query.dataUpdatedAt}
          />
          <div className="flex flex-wrap gap-2">
            {["all", ...Object.keys(info.counts), "archives"].map((v) => (
              <Button
                size="sm"
                variant={!reason && v === state ? "secondary" : "outline"}
                key={v}
                aria-pressed={!reason && v === state}
                onClick={() => select(v)}
                className="capitalize"
              >
                {v} {info.counts[v] ?? ""}
              </Button>
            ))}
            <Button aria-label="Refresh queue" size="icon" variant="ghost" onClick={() => query.refetch()}>
              <RefreshCw className="size-4" />
            </Button>
          </div>
          {!!info.counts.interrupted && (
            <p className="flex gap-2 rounded-lg bg-amber-500/10 p-3 text-sm">
              <ShieldAlert className="size-5 shrink-0" />
              Interrupted devices stay blocked. Verify their actual state and confirm the previous worker
              stopped before clearing them. Clearing never repeats a command.
            </p>
          )}
          {!data.items.length && !reason && <p className={muted}>No matching work.</p>}
          <ul className="divide-y">
            {data.items.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 break-words">
                  <div className="font-semibold">
                    {row.device ?? (row.kind === "archive" ? `Task #${row.id}` : `Device #${row.routerId}`)}
                  </div>
                  <div className={muted}>
                    {row.kind === "job" || row.kind === "archive" ? (
                      <Link className="underline" href={`/jobs/${row.runKey}`}>
                        Job #{row.runKey}
                        {row.batch ? ` · batch ${row.batch}` : ""}
                      </Link>
                    ) : row.kind === "upgrade" ? (
                      <Link className="underline" href="/upgrades">
                        Upgrade #{row.runKey}
                      </Link>
                    ) : (
                      row.kind
                    )}{" "}
                    · {new Date(row.updatedAt).toLocaleString()}
                  </div>
                </div>
                <div className="min-w-0 sm:text-right">
                  <strong className="capitalize text-sm">{row.state}</strong>
                  <p className={`${muted} [overflow-wrap:anywhere]`}>{row.blocker ?? row.note}</p>
                </div>
                {(row.state === "interrupted" ||
                  row.kind === "archive" ||
                  (row.kind === "backup" && ["queued", "blocked", "delayed"].includes(row.state))) && (
                  <RowControl row={row} save={save} busy={busy} />
                )}
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" disabled={page <= 1} onClick={() => go(page - 1)}>
              Previous
            </Button>
            <span>Page {page}</span>
            <Button variant="outline" disabled={!data.more} onClick={() => go(page + 1)}>
              Next
            </Button>
          </div>
        </section>
      ) : view === "Limits" ? (
        <Limits data={data} save={save} busy={busy} />
      ) : (
        <Retention data={data} save={save} busy={busy} browse={() => select("archives")} />
      )}
    </div>
  );
}
type Props = {
  data: OperationsPage;
  busy: boolean;
  save: (p: OperationsAction) => Promise<ManageOperations200 | undefined>;
};
function RowControl({ row, save, busy }: Omit<Props, "data"> & { row: OperationsPage["items"][number] }) {
  const [ask, setAsk] = useState(false);
  const archive = row.kind === "archive",
    ack = row.state === "interrupted";
  if (!ask)
    return (
      <Button variant="outline" onClick={() => setAsk(true)}>
        {ack ? "Verify device" : archive ? "Restore output" : "Cancel backup"}
      </Button>
    );
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        disabled={busy}
        onClick={() =>
          save({
            id: row.id,
            action: ack ? "acknowledge" : archive ? "restore" : "cancel",
            confirm: ack ? "VERIFIED" : archive ? "RESTORE" : "CANCEL",
          }).then(() => setAsk(false))
        }
      >
        {ack ? "I verified the device" : archive ? "Confirm restore" : "Confirm cancellation"}
      </Button>
      <Button variant="ghost" onClick={() => setAsk(false)}>
        Back
      </Button>
    </div>
  );
}
function Limits({ data, busy, save }: Props) {
  const [limits, set] = useState(data.limits);
  const available = data.groups.filter((g) => !limits.groups.some((x) => x.id === g.id));
  return (
    <form
      className={panel}
      onSubmit={(e) => {
        e.preventDefault();
        void save({ action: "limits", ...limits });
      }}
    >
      <h2 className="font-semibold">Concurrency limits</h2>
      <p className={muted}>
        Every matching group limit and the global limit apply together. A device accepts one operation at a
        time. Pausing stops new claims and new terminals, not active work.
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={limits.paused}
          onChange={(e) => set({ ...limits, paused: e.target.checked })}
        />
        Pause queue
      </label>
      <label className="block">
        Global limit
        <Input
          type="number"
          min={1}
          max={32}
          required
          className="mt-1 max-w-32"
          value={limits.global || ""}
          onChange={(e) => set({ ...limits, global: +e.target.value })}
        />
      </label>
      {limits.groups.map((g) => (
        <div key={g.id} className="flex flex-wrap items-center gap-2">
          <label className="min-w-0 break-words">
            {data.groups.find((x) => x.id === g.id)?.name ?? "Deleted group"}
            <Input
              type="number"
              className="mt-1 max-w-32"
              min={1}
              max={32}
              required
              value={g.limit || ""}
              onChange={(e) =>
                set({
                  ...limits,
                  groups: limits.groups.map((x) => (x === g ? { ...g, limit: +e.target.value } : x)),
                })
              }
            />
          </label>
          <Button
            type="button"
            variant="ghost"
            onClick={() => set({ ...limits, groups: limits.groups.filter((x) => x !== g) })}
          >
            Remove
          </Button>
        </div>
      ))}
      <select
        className="block max-w-full rounded-md border bg-background p-2"
        aria-label="Add group limit"
        value=""
        disabled={!available.length || limits.groups.length >= 16}
        onChange={(e) => set({ ...limits, groups: [...limits.groups, { id: +e.target.value, limit: 1 }] })}
      >
        <option value="" disabled>
          Add group limit
        </option>
        {available.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name}
          </option>
        ))}
      </select>
      <Button disabled={busy}>Save limits</Button>
    </form>
  );
}
function Retention({ data, busy, save, browse }: Props & { browse: () => void }) {
  const [policy, set] = useState(data.retentionPolicy),
    [preview, show] = useState<ManageOperations200>(),
    [confirm, type] = useState("");
  const word = policy.purge ? "DELETE" : "ARCHIVE";
  return (
    <section className={panel}>
      <h2 className="font-semibold">Output retention</h2>
      <p className={muted}>
        Move superseded successful output and connection logs out of job views. Reviews, retries, rollouts,
        failures, latest successful results and backups are excluded. Each pass handles up to 500 of each
        action.
      </p>
      <fieldset
        className="space-y-4"
        disabled={busy}
        onChange={() => {
          show(undefined);
          type("");
        }}
      >
        <label className="block">
          Archive after days
          <Input
            type="number"
            min={7}
            max={3650}
            className="max-w-32 mt-1"
            value={policy.archiveDays || ""}
            onChange={(e) => set({ ...policy, archiveDays: +e.target.value })}
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={policy.automatic}
            onChange={(e) => set({ ...policy, automatic: e.target.checked })}
          />
          Repeat daily
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={policy.purge}
            onChange={(e) => set({ ...policy, purge: e.target.checked })}
          />
          Permanently delete expired archives
        </label>
        {policy.purge && (
          <label className="block">
            Days in archive before deletion
            <Input
              type="number"
              className="mt-1 max-w-32"
              min={30}
              max={3650}
              value={policy.purgeDays || ""}
              onChange={(e) => set({ ...policy, purgeDays: +e.target.value })}
            />
          </label>
        )}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => save({ action: "preview", policy }).then(show)}>Preview counts</Button>
          <Button variant="outline" onClick={browse}>
            Browse archives
          </Button>
        </div>
      </fieldset>
      {preview?.revision && (
        <div className="space-y-3 rounded-lg border p-3">
          <p role="status">
            Archive {preview.archive} · Permanently delete {preview.purge}
          </p>
          <label className="block">
            Type {word} to run now{policy.automatic ? " and repeat daily" : " and disable automatic passes"}.{" "}
            {policy.purge ? "Deleted output cannot be restored." : ""}
            <Input className="mt-1 max-w-52" value={confirm} onChange={(e) => type(e.target.value)} />
          </label>
          <Button
            disabled={busy || confirm !== word}
            onClick={async () => {
              await save({ action: "apply", policy, confirm, revision: preview.revision });
              show(undefined);
              type("");
            }}
          >
            Apply retention
          </Button>
        </div>
      )}
    </section>
  );
}
