import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import {
  decideChange,
  getGetGovernanceQueryKey,
  getGovernance,
  getInspectChangeQueryKey,
  useInspectChange,
  saveRequirements,
  type ChangeReview,
  type ReviewRequirements,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { formatDate } from "@/lib/utils";
import { useAuth } from "@/contexts/auth-context";
import { useQueryClient } from "@tanstack/react-query";
import { useConfirm } from "@/components/confirm-dialog";
import { pastDeadline, useApprovalDeadlines } from "./approval-deadlines";
import { Outcome, past, refusal, useDecisions, type Decision, type Note } from "./approval-outcomes";

function Requirements({ current }: { current: ReviewRequirements }) {
  const [form, set] = useState(current),
    [status, message] = useState(""),
    [busy, setBusy] = useState(false);
  const client = useQueryClient();
  const confirm = useConfirm();
  async function save() {
    if (
      !(await confirm({
        title: "Change approval requirements?",
        description:
          "New protected operations will wait for a different reviewer and requester release. Existing requests still require review. Make sure a second reviewer has access.",
        confirmLabel: "Save requirements",
      }))
    )
      return;
    setBusy(true);
    try {
      await saveRequirements(form);
      await client.invalidateQueries();
      message("Requirements saved.");
    } catch {
      message("Could not save. Enter 1–168 hours.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card className="glass-panel p-4">
      <details>
        <summary className="cursor-pointer font-semibold">Approval requirements</summary>
        <fieldset disabled={busy} className="grid gap-3 mt-3">
          <label>
            <input
              type="checkbox"
              checked={form.jobs}
              onChange={(e) => set({ ...form, jobs: e.target.checked })}
            />{" "}
            All script jobs, retries and scheduled runs
          </label>
          <label>
            <input
              type="checkbox"
              checked={form.upgrades}
              onChange={(e) => set({ ...form, upgrades: e.target.checked })}
            />{" "}
            Firmware upgrades
          </label>
          <label className="flex flex-wrap gap-2 items-center">
            Expires after{" "}
            <Input
              className="w-24"
              type="number"
              min="1"
              max="168"
              value={form.hours}
              onChange={(e) => set({ ...form, hours: Number(e.target.value) })}
            />{" "}
            hours
          </label>
          <p className="text-sm text-muted-foreground">
            Job review disables raw terminals and unreviewed prompt input. Each scheduled occurrence needs a
            new approval. Firmware reviewers must be admins.
          </p>
          <Button className="w-fit" onClick={save}>
            Save requirements
          </Button>
          <p role="status">{status}</p>
        </fieldset>
      </details>
    </Card>
  );
}
function Inspection({ r, overdue, onSend, onUnconfirmed }: {
  r: ChangeReview;
  overdue: boolean;
  onSend: () => void;
  onUnconfirmed: () => void;
}) {
  const queryKey = getInspectChangeQueryKey(r.id);
  const inspection = useInspectChange(r.id, {
    query: { queryKey, retry: false, staleTime: 0, refetchOnMount: "always" },
  });
  const [reason, setReason] = useState(""),
    [error, setError] = useState(""),
    [confirming, setConfirming] = useState(false);
  const withdraw = useRef<HTMLButtonElement>(null);
  const open = useRef(true);
  const notice = useRef<HTMLParagraphElement>(null);
  const client = useQueryClient();
  // Outlives this inspection, so closing it or leaving the page keeps the lock.
  const decisions = useDecisions();
  const sent = decisions.all[r.id]?.status;
  const busy = sent === "sending" || sent === "saved";
  // A failed, pending or paused refetch can still carry the last successful response.
  const checking = !inspection.isFetchedAfterMount || inspection.fetchStatus !== "idle";
  const data = !checking && inspection.isSuccess ? inspection.data : undefined;
  const failure = checking ? null : inspection.error;
  const mismatch = failure?.status === 409;
  // Allow closing during an ordinary recheck, but not after denial or during outage recovery.
  const canClose = !overdue && !sent && (inspection.isSuccess || mismatch);
  const ready = canClose && !!data;
  useEffect(() => {
    if (inspection.isError || overdue) setConfirming(false);
  }, [inspection.isError, overdue]);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  function current() {
    // A refetch can start before React commits the disabled button state.
    const live = client.getQueryState(queryKey);
    return (
      ready &&
      !pastDeadline(r) &&
      live?.status === "success" &&
      live.fetchStatus === "idle" &&
      !live.isInvalidated &&
      live.data === data
    );
  }
  async function decide(action: string) {
    // A burst of activations can reach this handler before React commits
    // the disabled fieldset. Claim the decision synchronously.
    // Recheck wall time synchronously in case the browser delayed our timer.
    if (decisions.has(r.id) || !canClose || pastDeadline(r)) return;
    if ((action === "approve" || action === "release") && !current()) return;
    decisions.start(r.id, action, r.state);
    setError("");
    onSend();
    try {
      const receipt = await decideChange({ id: r.id, action, reason });
      if (receipt?.id !== r.id) throw new Error("Unconfirmed decision");
    } catch (e) {
      const refused = refusal(e);
      if (!refused) {
        // Take focus only while the request is still open.
        if (open.current) onUnconfirmed();
        decisions.answer(r.id, "unknown");
      } else if (open.current) {
        setError(refused);
        decisions.remove(r.id);
      } else decisions.answer(r.id, "refused", refused);
      return;
    }
    // Stays locked until the inbox shows the result, even if that read fails.
    decisions.answer(r.id, "saved");
    await client.invalidateQueries();
  }
  return (
    <section className="space-y-3 mt-4 border-t pt-4">
      {mismatch ? (
        <p role="alert">
          The snapshot no longer matches. Withdraw or reject this request and submit a fresh change.
        </p>
      ) : failure?.status === 401 ? (
        <p role="alert" ref={notice} tabIndex={-1}>
          Sign in again to inspect this request.
        </p>
      ) : failure?.status === 403 ? (
        <p role="alert" ref={notice} tabIndex={-1}>
          You don’t have access to inspect this request. Ask an administrator to check your permissions.
        </p>
      ) : failure ? (
        <>
          <p role="alert" ref={notice} tabIndex={-1}>
            Inspection is temporarily unavailable. Retrying won’t submit a decision.
          </p>
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void inspection.refetch({ cancelRefetch: false })}
          >
            Retry inspection
          </Button>
        </>
      ) : !data ? (
        <p role="status">
          {inspection.isPaused ? "Waiting for a connection to check the snapshot…" : "Checking the snapshot…"}
        </p>
      ) : (
        <>
          <strong>{data.name}</strong>
          <p className="text-amber-400">{data.risk}</p>
          <p>
            {data.scheduleId && `Schedule #${data.scheduleId} · `}
            {data.sourceId && `Source job #${data.sourceId} · `}Window:{" "}
            {data.window ? JSON.stringify(data.window) : "Until request expires"}
          </p>
          <details>
            <summary className="cursor-pointer">Execution settings</summary>
            <pre className="whitespace-pre-wrap break-all">{JSON.stringify(data.settings, null, 2)}</pre>
          </details>
          {data.targets.map((t) => (
            <div key={t.id} className="space-y-1">
              <p className="font-semibold">
                {t.name} · {t.address}
              </p>
              {t.before !== undefined && (
                <>
                  <p className="text-sm">{t.policy}</p>
                  <p>Before · saved configuration</p>
                  <pre className="rounded-md bg-muted p-3 whitespace-pre-wrap break-all">{t.before}</pre>
                  <p>Proposed configuration</p>
                </>
              )}
              <pre className="rounded-md bg-muted p-3 whitespace-pre-wrap break-all">{t.change}</pre>
            </div>
          ))}
        </>
      )}
      {busy && (
        <p role="status">{sent === "saved" ? "Decision saved. Updating your inbox…" : "Submitting decision…"}</p>
      )}
      {sent === "unknown" && <p>Check the status of your last decision before deciding again.</p>}
      <fieldset disabled={!canClose} aria-busy={busy} className="flex flex-wrap gap-2">
        {r.state === "pending" && r.canReview && (
          <>
            <label className="w-full">
              Decision reason
              <Input
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Explain your decision without including secrets"
              />
            </label>
            <Button disabled={!ready || reason.trim().length < 3} onClick={() => decide("approve")}>
              Approve
            </Button>
            <Button variant="outline" disabled={reason.trim().length < 3} onClick={() => decide("reject")}>
              Reject
            </Button>
          </>
        )}
        {r.mine && r.state === "approved" && (
          <AlertDialog
            open={confirming && !inspection.isError && !overdue}
            onOpenChange={(open) => setConfirming(open && current())}
          >
            <AlertDialogTrigger asChild>
              <Button disabled={!ready}>Release approved change</Button>
            </AlertDialogTrigger>
            <AlertDialogContent
              onCloseAutoFocus={(event) => {
                if (overdue) {
                  event.preventDefault();
                  document.getElementById(`approval-deadline-${r.id}`)?.focus();
                } else if (!ready && withdraw.current) {
                  event.preventDefault();
                  (notice.current ?? withdraw.current).focus();
                }
              }}
            >
              <AlertDialogHeader>
                <AlertDialogTitle>Release this exact change?</AlertDialogTitle>
                <AlertDialogDescription>
                  Start a live {r.kind} on {r.count} reviewed devices. This can interrupt connectivity.{" "}
                  Expires {formatDate(r.expiresAt)}.
                </AlertDialogDescription>
              </AlertDialogHeader>
              {checking && <p role="status">Checking the snapshot…</p>}
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction disabled={!ready} onClick={() => decide("release")}>
                  Start approved change
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        )}
        {r.mine && (
          <Button ref={withdraw} variant="outline" onClick={() => decide("withdraw")}>
            Withdraw
          </Button>
        )}
      </fieldset>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
// One wording for every reason: hidden, never existed, or no approval access.
export function RequestUnavailable({ children }: { children: ReactNode }) {
  return (
    <Card className="glass-panel p-4 space-y-3 text-sm">
      <div role="status" className="space-y-1">
        <h2 className="font-semibold text-base">This request isn’t available to you</h2>
        <p>It may not exist, or your access may not include it. Check the link with the person who sent it.</p>
      </div>
      <Button asChild variant="outline">
        {children}
      </Button>
    </Card>
  );
}
export function ApprovalInbox({
  reviews,
  settings,
  link,
  fresh,
}: {
  reviews: ChangeReview[];
  settings: ReviewRequirements;
  link: string | null; // the request ID in the address, if any
  fresh: boolean; // false while only an earlier copy of the inbox is loaded
}) {
  // -1 never matches a request, so a damaged link is treated like a missing one.
  const initial = link === null ? 0 : /^[1-9]\d{0,9}$/.test(link) ? Number(link) : -1;
  const { user } = useAuth(),
    [selected, setSelected] = useState(initial),
    [filter, setFilter] = useState(initial ? "all" : "open");
  const openFilter = useRef<HTMLButtonElement>(null);
  const client = useQueryClient();
  const decisions = useDecisions();
  const [notes, setNotes] = useState<Record<number, Note>>({});
  const [checking, setChecking] = useState(0);
  const [failed, setFailed] = useState(0);
  const announce = useRef(0);

  function settle(id: number, entry: Decision, now: ChangeReview | undefined) {
    // The Check status button goes away. Don't drop keyboard focus with it.
    if (document.activeElement?.closest(`#approval-outcome-${id}`)) announce.current = id;
    decisions.remove(id);
    const text = !now
      ? `Request #${id} is no longer in your inbox.`
      : now.state === entry.from
        ? `Request #${id} is still ${now.state}. Your decision had not been recorded when we checked at ${formatDate(new Date().toISOString())}. You can decide again.`
        : `Request #${id} is now ${now.state}. Your decision was not sent again.`;
    setNotes((old) => ({ ...old, [id]: { text } }));
  }
  // An ordinary refresh settles an unknown outcome too, but only by showing a
  // different state. The same state may come from a read that started before the
  // decision. A decision still being sent stays locked whatever the inbox shows.
  useEffect(() => {
    for (const [key, entry] of Object.entries(decisions.all)) {
      const id = Number(key);
      const now = reviews.find((r) => r.id === id);
      if (entry.status === "refused") {
        decisions.remove(id);
        setNotes((old) => ({ ...old, [id]: { text: `Request #${id}: ${entry.message}`, refused: true } }));
      } else if (entry.status === "saved") {
        const open = now && ["pending", "approved"].includes(now.state);
        if (!open || now.state === past[entry.action]) decisions.remove(id);
      } else if (entry.status === "unknown" && now?.state !== entry.from) settle(id, entry, now);
    }
  }, [reviews, decisions.all]);
  async function check(id: number, entry: Decision) {
    setChecking(id);
    setFailed(0);
    try {
      // Start a new read. A failed one must not replace the page like a failed
      // refresh would, so it does not go through the inbox query.
      const queryKey = getGetGovernanceQueryKey();
      await client.cancelQueries({ queryKey, exact: true });
      const inbox = await getGovernance();
      if (!Array.isArray(inbox?.reviews)) throw new Error("Unreadable inbox");
      client.setQueryData(queryKey, inbox);
      settle(id, entry, inbox.reviews.find((r) => r.id === id));
    } catch {
      setFailed(id);
    } finally {
      announce.current = id;
      setChecking(0);
    }
  }
  const unknown = Object.keys(decisions.all).filter((id) => decisions.all[Number(id)].status === "unknown");
  const outcomes = [...new Set([...unknown, ...Object.keys(notes)].map(Number))];
  const asOf = useApprovalDeadlines(reviews);
  const inspected = reviews.find((r) => r.id === selected);
  // Decide from the inbox alone. Never ask the server about an unlisted ID, and
  // use the same words whether it is hidden from this account or never existed.
  const missing = initial !== 0 && selected === initial && filter === "all" && !inspected;
  const expired = inspected?.state === "expired";
  const awaitingExpiry =
    inspected && ["pending", "approved"].includes(inspected.state) && pastDeadline(inspected, asOf);
  const rows = reviews.filter(
    (r) =>
      filter === "all" ||
      (filter === "mine"
        ? r.mine
        : filter === "review"
          ? r.canReview && r.state === "pending"
          : ["approved", "pending"].includes(r.state)),
  );
  // A linked request may be far below newer entries. Keep the existing
  // inspection and decision checks, but put that row in view on arrival.
  if (initial && selected === initial && filter === "all" && inspected) {
    rows.splice(rows.indexOf(inspected), 1);
    rows.unshift(inspected);
  }
  return (
    <div className="space-y-4 text-sm">
      {user?.role === "admin" && <Requirements current={settings} key={JSON.stringify(settings)} />}
      <p>
        Review the change and targets before deciding. Approval never runs a change automatically. The
        requester releases it before it expires.
      </p>
      <div className="flex flex-wrap gap-2">
        {[
          ["open", "Open"],
          ["review", "Needs my review"],
          ["mine", "My requests"],
          ["all", "All decisions"],
        ].map(([key, label]) => (
          <Button
            key={key}
            ref={key === "open" ? openFilter : undefined}
            size="sm"
            variant={filter === key && !missing ? "default" : "outline"}
            onClick={() => {
              setFilter(key);
              if (missing) setSelected(0);
            }}
          >
            {label}
          </Button>
        ))}
      </div>
      {outcomes.map((id) => {
        const entry = unknown.includes(String(id)) ? decisions.all[id] : undefined;
        return (
          <Outcome
            key={id}
            id={id}
            entry={entry}
            note={notes[id]}
            checking={checking === id}
            failed={failed === id}
            announce={announce}
            onCheck={() => entry && void check(id, entry)}
          />
        );
      })}
      {(expired || awaitingExpiry) && (
        <p
          role="alert"
          tabIndex={-1}
          id={`approval-deadline-${selected}`}
          className="border-l-2 border-amber-500 pl-3"
        >
          {expired
            ? `Request #${selected} expired. Submit a fresh request to proceed.`
            : `The deadline for request #${selected} has passed. Waiting for server confirmation.`}
        </p>
      )}
      {missing && !fresh && <p role="status">Checking your inbox for this request…</p>}
      {missing && fresh && (
        <RequestUnavailable>
          {/* Replace the dead link so Back does not return to it. */}
          <Link
            replace
            href="/governance?tab=approvals"
            onClick={() => {
              setSelected(0);
              setFilter("open");
              openFilter.current?.focus();
            }}
          >
            View open approvals
          </Link>
        </RequestUnavailable>
      )}
      {!missing && !rows.length && <p role="status">No matching requests.</p>}
      {(missing ? [] : rows).map((r) => (
        <Card key={r.id} className="glass-panel p-4 break-words">
          <div className="flex gap-3 flex-wrap items-center justify-between">
            <div className="space-y-1">
              <h2 className="font-semibold text-base">
                #{r.id} · {r.kind === "job" ? "Script job" : "Firmware upgrade"} · {r.count} devices
              </h2>
              <p>
                Requested by {r.by} · {formatDate(r.createdAt)}
              </p>
              <p className="text-primary capitalize">
                {["pending", "approved"].includes(r.state)
                  ? pastDeadline(r, asOf)
                    ? `Deadline reached · ${formatDate(r.expiresAt)}`
                    : `${r.state} · Expires ${formatDate(r.expiresAt)}`
                  : r.state}
              </p>
              {r.reviewer && (
                <p>
                  Reviewer #{r.reviewer} · {r.decidedAt && formatDate(r.decidedAt)} · {r.reason}
                </p>
              )}
              {r.jobId && (r.mine || user?.role === "admin") && (
                <Link className="underline" href={`/jobs/${r.jobId}`}>
                  Job #{r.jobId}
                </Link>
              )}
              {r.upgradeId && (
                <Link className="underline" href={`/upgrades?run=${r.upgradeId}`}>
                  Upgrade #{r.upgradeId}
                </Link>
              )}
            </div>
            {["pending", "approved"].includes(r.state) && (
              <Button
                variant="outline"
                onClick={() => setSelected(selected === r.id ? 0 : r.id)}
                aria-expanded={selected === r.id}
              >
                {selected === r.id ? "Close" : "Inspect change"}
              </Button>
            )}
          </div>
          {selected === r.id && ["pending", "approved"].includes(r.state) && (
            <Inspection
              r={r}
              overdue={pastDeadline(r, asOf)}
              onSend={() => setNotes(({ [r.id]: _, ...rest }) => rest)}
              onUnconfirmed={() => {
                announce.current = r.id;
              }}
            />
          )}
        </Card>
      ))}
    </div>
  );
}
