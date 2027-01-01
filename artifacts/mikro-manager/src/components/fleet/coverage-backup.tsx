import { useEffect, useRef, useState } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { Archive, CirclePlay, Clock } from "lucide-react";
import { z } from "zod/v4";
import {
  getGetBackupCoverageQueryKey,
  runBackups,
  type BackupCoverageDevice,
} from "@workspace/api-client-react";
import { cn, formatDate } from "@/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";

type Target = Pick<BackupCoverageDevice, "id" | "name" | "openBackup">;
type Run = {
  names: string[];
  at: string;
  status: "sending" | "started" | "refused" | "unknown";
  reason?: string; // why it was refused
};
const accepted = z.object({ targeted: z.number() });
const devices = (n: number) => `${n} device${n === 1 ? "" : "s"}`;

// Only a 4xx reply proves that nothing started. A dropped connection, a
// gateway error or an unreadable reply can all follow an accepted request.
function refusal(error: unknown) {
  const { status } = (error ?? {}) as { status?: number };
  if (!status || status < 400 || status >= 500 || status === 408) return undefined;
  if (status === 409)
    return "At least one of these devices is no longer in inventory. Choose Refresh, then check your selection.";
  if (status === 401 || status === 403)
    return "Your access has changed. Reload the page, or ask an administrator if you still need it.";
  return "The server did not accept the request. Choose Refresh and try again.";
}

// "scope" is the account, filter and page. "items" are the devices listed for
// it, and "readAt" changes with every completed read.
export function useCoverageBackup(
  viewerId: number,
  scope: string,
  items: Target[] | undefined,
  readAt: number,
) {
  const client = useQueryClient();
  // In memory and per account, so the outcome outlasts a filter change or a
  // visit to History. Sign-out clears the query cache.
  const queryKey = ["coverage-backup", viewerId];
  const read = () => client.getQueryData<Run | null>(queryKey);
  const { data: run } = useQuery<Run | null>({
    queryKey,
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });
  const [ids, setIds] = useState<number[]>([]);
  // What the open question names, and exactly what is sent if it is accepted.
  const [review, setReview] = useState<Target[]>([]);
  const [asking, setAsking] = useState(false);
  const answered = useRef(true);
  const [seen, setSeen] = useState(scope);
  if (seen !== scope) {
    setSeen(scope);
    setIds([]);
    setAsking(false);
  }
  // A device that left this page is not selected if it comes back later.
  useEffect(() => {
    if (items) setIds((all) => all.filter((id) => items.some((d) => d.id === id)));
  }, [readAt]);

  const selected = (items ?? []).filter((d) => ids.includes(d.id));
  const sending = run?.status === "sending";

  async function send(targets: Target[]) {
    if (!targets.length || read()?.status === "sending") return;
    const sent = { names: targets.map((d) => d.name), at: new Date().toISOString() };
    client.setQueryData<Run | null>(queryKey, { ...sent, status: "sending" });
    let result: Pick<Run, "status" | "reason">;
    try {
      const reply = accepted.parse(
        await runBackups({ routerIds: targets.map((d) => d.id) }, { signal: AbortSignal.timeout(30_000) }),
      );
      if (reply.targeted !== targets.length) throw Error("Unconfirmed result");
      result = { status: "started" };
    } catch (error) {
      const reason = refusal(error);
      result = reason ? { status: "refused", reason } : { status: "unknown" };
    }
    // An answer that arrives after sign-out has nobody left to tell.
    if (!read()) return;
    client.setQueryData<Run | null>(queryKey, { ...sent, ...result });
    if (result.status === "refused") return;
    setIds((all) => all.filter((id) => !targets.some((d) => d.id === id)));
    // The list was read before this request. Read it again, so that it and the
    // next question show what is now in the queue. Reading never starts a backup.
    void client.invalidateQueries({ queryKey: getGetBackupCoverageQueryKey() });
  }

  return {
    run,
    sending,
    selected,
    listed: items?.length ?? 0,
    toggle: (id: number) =>
      setIds((all) => (all.includes(id) ? all.filter((other) => other !== id) : [...all, id])),
    toggleAll: (on: boolean) => setIds(on ? (items ?? []).map((d) => d.id) : []),
    // The list can be read again under an open question. The names stay as they
    // were asked about, but each queue state follows the latest read.
    review: review.map((d) => ({
      ...d,
      openBackup: items?.find((item) => item.id === d.id)?.openBackup ?? d.openBackup,
    })),
    asking,
    ask() {
      if (!selected.length || sending) return;
      answered.current = false;
      setReview(selected);
      setAsking(true);
    },
    cancel() {
      answered.current = true;
      setAsking(false);
    },
    // The dialog can still be clicked while it fades out: after an answer, or
    // after Back dropped the selection it asked about.
    accept() {
      if (!asking || answered.current) return;
      answered.current = true;
      setAsking(false);
      void send(review);
    },
    dismiss: () => client.setQueryData<Run | null>(queryKey, null),
  };
}
type CoverageBackup = ReturnType<typeof useCoverageBackup>;

// Says nothing for a device without an open backup. That is not proof that the
// last one worked, or that none was added after the list was read.
export function OpenBackup({ device }: { device: Target }) {
  if (device.openBackup === "none") return null;
  const running = device.openBackup === "running";
  const Icon = running ? CirclePlay : Clock;
  return (
    <p className="flex items-center gap-1.5 text-xs font-medium text-blue-400 [.light_&]:text-blue-800">
      <Icon aria-hidden className="size-3.5 shrink-0" />
      {running ? "Backup running" : "Backup waiting"}
    </p>
  );
}

export function SelectDevice({ backup, device }: { backup: CoverageBackup; device: Target }) {
  return (
    <Checkbox
      aria-label={`Select ${device.name}`}
      checked={backup.selected.some((d) => d.id === device.id)}
      disabled={backup.sending}
      onCheckedChange={() => backup.toggle(device.id)}
      // A larger touch area than the box itself.
      className="relative mt-0.5 before:absolute before:-inset-3.5"
    />
  );
}

export function SelectionToolbar({ backup }: { backup: CoverageBackup }) {
  const { selected, listed, sending } = backup;
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b px-4 py-2">
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <Checkbox
          checked={selected.length === listed}
          disabled={sending}
          onCheckedChange={(on) => backup.toggleAll(on === true)}
        />
        Select all {listed} on this page
      </label>
      <Button
        id="back-up-selected"
        variant="outline"
        disabled={!selected.length || sending}
        onClick={backup.ask}
      >
        <Archive aria-hidden className="size-4" />
        {selected.length ? `Back up ${devices(selected.length)}` : "Back up selected"}
      </Button>
    </div>
  );
}

// Keep this mounted while the list reloads: returning to the window reads
// coverage again, which must not close the question or hide an outcome.
export function BackupRequest({ backup, onDismiss }: { backup: CoverageBackup; onDismiss: () => void }) {
  const { run, review, asking } = backup;
  const notice = useRef<HTMLDivElement>(null);
  const accepting = useRef(false);
  const problem = run?.status === "refused" || run?.status === "unknown";
  const open = review.filter((d) => d.openBackup !== "none").length;
  return (
    <>
      <div
        ref={notice}
        tabIndex={-1}
        role={problem ? "alert" : "status"}
        className={
          run
            ? cn(
                "space-y-2 rounded-xl border bg-card p-4 text-sm [overflow-wrap:anywhere]",
                problem && "border-amber-500/60 bg-amber-500/10",
              )
            : "sr-only"
        }
      >
        {run && (
          <>
            <p className="font-semibold">
              {run.status === "sending"
                ? `Starting backups for ${devices(run.names.length)}…`
                : run.status === "started"
                  ? `Backups started for ${devices(run.names.length)}`
                  : run.status === "refused"
                    ? "No backup was started"
                    : "We can’t tell if these backups started"}
            </p>
            {run.status === "started" && (
              <p>
                Started {formatDate(run.at)}. This does not mean that they worked. They run in the background
                and can wait in the queue. The list says which devices have a backup waiting or running.
                Choose Refresh to update it.
              </p>
            )}
            {run.status === "refused" && <p>{run.reason}</p>}
            {run.status === "unknown" && (
              <p>
                The request was sent {formatDate(run.at)}, but no confirmation came back. This page never
                sends it again by itself. Choose Refresh and look for a backup that is waiting or running, or
                a later attempt, before you start them again.
              </p>
            )}
            <p className="text-muted-foreground">{run.names.join(", ")}</p>
            {run.status !== "sending" && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  backup.dismiss();
                  onDismiss();
                }}
              >
                Dismiss
              </Button>
            )}
          </>
        )}
      </div>
      <AlertDialog open={asking} onOpenChange={(open) => !open && backup.cancel()}>
        <AlertDialogContent
          className="max-h-[90dvh] w-[calc(100%-1.5rem)] grid-rows-[auto_minmax(0,1fr)_auto] rounded-2xl"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            const button = document.getElementById("back-up-selected");
            if (accepting.current || !button) notice.current?.focus();
            else button.focus();
            accepting.current = false;
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Back up {devices(review.length)} now?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2">
                <p>
                  SSH Commander will contact {review.length === 1 ? "this device" : "each of these devices"}{" "}
                  and save its configuration. Nothing starts until you confirm.
                </p>
                {open > 0 && (
                  <p className="rounded-lg border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-foreground">
                    {review.length === 1 ? "This device" : `${open} of these devices`} already{" "}
                    {open === 1 ? "has" : "have"} a backup waiting or running. If you start,{" "}
                    {open === 1 ? "it gets" : "they get"} another one.
                  </p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <ul
            tabIndex={0}
            aria-label="Devices to back up"
            className="max-h-72 divide-y overflow-y-auto rounded-lg border text-sm focus-visible:ring-2 focus-visible:ring-ring"
          >
            {review.map((d) => (
              <li
                key={d.id}
                className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-2 [overflow-wrap:anywhere]"
              >
                <span className="min-w-0">{d.name}</span>
                <OpenBackup device={d} />
              </li>
            ))}
          </ul>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                accepting.current = true;
                backup.accept();
              }}
            >
              Start {review.length === 1 ? "backup" : "backups"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
