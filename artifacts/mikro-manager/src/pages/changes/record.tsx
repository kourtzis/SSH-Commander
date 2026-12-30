import { useState } from "react";
import { Link } from "wouter";
import { useQuery } from "@tanstack/react-query";
import {
  controlFleetChange,
  exportFleetChange,
  readFleetChange,
  type EvidenceSet,
  type ChangeInstruction,
  type ChangeEvidence,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/contexts/auth-context";
import { useConfirm } from "@/components/confirm-dialog";
import { panel, muted, textLink, Status, ProposalView, finished, problem, focusStep } from "./shared";
import { selectClass } from "../jobs/rollout-settings";
const describe = (r?: ChangeEvidence) =>
  r
    ? `${r.status} · ${r.health} · policy ${r.policy} · ${r.backup ? "backup #" + r.backup : "no saved backup"}`
    : "Unavailable";
function Compare({ items }: { items: EvidenceSet[] }) {
  const [from, left] = useState(0),
    [to, right] = useState(-1);
  const a = items[from],
    b = items[to < 0 ? items.length - 1 : to];
  if (items.length < 2) return <p className={muted}>Save another snapshot to compare observations.</p>;
  return (
    <>
      <div className="grid sm:grid-cols-2 gap-2">
        {["From", "To"].map((name, index) => (
          <label key={name}>
            {name}
            <select
              className={selectClass}
              value={index ? (to < 0 ? items.length - 1 : to) : from}
              onChange={(e) => (index ? right : left)(+e.target.value)}
            >
              {items.map((x, i) => (
                <option key={i} value={i}>
                  {x.name} · {new Date(x.at).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      {a.devices.map((r) => {
        const other = b.devices.find((x) => x.id === r.id);
        return (
          <div key={r.id} className="text-sm border-t pt-2">
            <strong>Device #{r.id}</strong>
            {describe(r) === describe(other) ? (
              <p>Unchanged · {describe(r)}</p>
            ) : (
              <>
                <p>− {describe(r)}</p>
                <p>+ {describe(other)}</p>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}
export function RecordView({ id }: { id: number }) {
  const { user } = useAuth(),
    confirm = useConfirm();
  const {
    data: r,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["fleet-change", user?.id, user?.role, user?.accessRevision, id],
    queryFn: () => readFleetChange(id),
    refetchInterval: 5000,
  });
  const [busy, spin] = useState(false),
    [status, msg] = useState(""),
    [note, write] = useState(""),
    [name, label] = useState("");
  // Set only by a calendar row, so the entry before this one is that calendar.
  const [fromCalendar] = useState(() => window.history.state?.fromCalendar === true);
  const back = fromCalendar && (
    <Link
      href="/changes?view=Calendar"
      className={textLink}
      onClick={(event) => {
        event.preventDefault();
        window.history.back();
      }}
    >
      ← Back to calendar
    </Link>
  );
  if (isError)
    return (
      <div className="space-y-4">
        {back}
        <p role="alert">
          This change is unavailable.{" "}
          <Link className={textLink} href="/changes">
            Return to runbooks
          </Link>
        </p>
      </div>
    );
  if (!r) return <p role="status">Loading change…</p>;
  const c = r.summary,
    end = finished.includes(c.state),
    mine = c.owner === user?.id;
  const act = async (action: ChangeInstruction["action"] | "export") => {
    if (
      action === "cancel" &&
      !(await confirm({
        title: "Cancel this change?",
        description: "Stop remaining work. A command already sent cannot be undone.",
        confirmLabel: "Cancel change",
      }))
    )
      return;
    spin(true);
    msg("");
    try {
      if (action === "export") {
        const report = await exportFleetChange(id);
        const link = document.createElement("a");
        link.href = URL.createObjectURL(
          new Blob([JSON.stringify(report, null, 2)], { type: "application/json" }),
        );
        link.download = `change-${id}.json`;
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        msg("Redacted report downloaded.");
      } else {
        await controlFleetChange(id, {
          action,
          batch: r.batch,
          text: action === "note" ? note : action === "snapshot" ? name : undefined,
        });
        if (action === "note") write("");
        if (action === "snapshot") label("");
        await refetch();
        msg("Change record updated.");
      }
    } catch (e) {
      msg(problem(e));
    } finally {
      spin(false);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-x-4 gap-y-2">
        {back}
        <Link href="/changes?view=History" className={textLink}>
          ← Change history
        </Link>
      </div>
      <section className={panel}>
        <div className="flex flex-wrap justify-between gap-2">
          <h2 className="font-semibold text-xl" tabIndex={-1} ref={focusStep}>
            #{id} · {c.title} v{c.version}
          </h2>
          <Status state={c.paused ? "paused" : c.state} />
        </div>
        <p className={muted}>
          Requester #{c.owner} · {new Date(c.due).toLocaleString()} · {c.ids.length} devices{" "}
          {c.sourceId && (
            <Link className={textLink} href={`/changes/${c.sourceId}`}>
              · Recovery of #{c.sourceId}
            </Link>
          )}
        </p>
        {c.state === "held" && (
          <p role="status">
            A required check failed. Check device health, policy and the maintenance window before retrying.
            No write has started.
          </p>
        )}
        {c.state === "review" && (
          <p>
            {r.review === "approved"
              ? "The requester must release this change in Approvals."
              : "An independent reviewer must inspect and approve this change."}
          </p>
        )}
        {c.state === "running" && (
          <p>
            Batch {r.batch} · {r.phase} · {r.devices.filter((d) => d.status === "success").length} succeeded
          </p>
        )}
        <nav aria-label="Change evidence" className="flex flex-wrap gap-4 text-sm">
          {c.reviewId && (
            <Link className={textLink} href={`/governance?tab=approvals&review=${c.reviewId}`}>
              Approval #{c.reviewId} · {r.review}
            </Link>
          )}
          {c.jobId && (
            <Link className={textLink} href={`/jobs/${c.jobId}`}>
              Job #{c.jobId}
            </Link>
          )}
          {user?.role === "admin" && (
            <Link className={textLink} href={`/audit?q=Change%20%23${id}`}>
              Audit log
            </Link>
          )}
        </nav>
        {r.reviewer && (
          <p className={muted}>
            Reviewer #{r.reviewer} {r.decided && `· ${new Date(r.decided).toLocaleString()}`}{" "}
            {r.released && `· Released ${new Date(r.released).toLocaleString()}`}
          </p>
        )}
        {r.expires && !end && (
          <p className={muted}>Approval expires {new Date(r.expires).toLocaleString()}</p>
        )}
        <div className="flex flex-wrap gap-2">
          {(mine || (user?.role === "admin" && c.state !== "review")) && !end && (
            <>
              {mine && c.state === "held" && (
                <Button disabled={busy} onClick={() => act("retry")}>
                  Retry checks
                </Button>
              )}
              {c.state !== "held" && c.state !== "review" && (!c.paused || mine) && (
                <Button disabled={busy} onClick={() => act(c.paused ? "resume" : "pause")}>
                  {c.paused ? "Resume" : "Pause"}
                </Button>
              )}
              {mine && r.phase === "awaiting continue" && !c.paused && (
                <Button disabled={busy} onClick={() => act("continue")}>
                  Continue next batch
                </Button>
              )}
              <Button variant="outline" disabled={busy} onClick={() => act("cancel")}>
                Cancel change
              </Button>
            </>
          )}
          {mine && end && c.jobId && r.released && (
            <Button asChild>
              <Link href={`/changes?recover=${id}`}>Plan recovery</Link>
            </Button>
          )}
          <Button variant="outline" disabled={busy} onClick={() => act("export")}>
            Export redacted report
          </Button>
        </div>
      </section>
      {status && (
        <p className="sticky top-2 z-10 rounded-lg bg-card border p-3 shadow-sm" role="status">
          {status}
        </p>
      )}
      <section className={panel}>
        <h2 className="font-semibold">Device progress</h2>
        {r.devices.map((d) => (
          <div className="flex flex-wrap justify-between gap-2 border-t pt-2 text-sm" key={d.id}>
            <Link className={textLink} href={`/routers/${d.id}`}>
              {r.plan.devices.find((x) => x.id === d.id)?.name} · Batch {d.batch}
            </Link>
            <span>{d.status}</span>
          </div>
        ))}
      </section>
      <details className={panel}>
        <summary className="font-semibold cursor-pointer">Reviewed path and differences</summary>
        <ProposalView plan={r.plan} />
      </details>
      <section className={panel}>
        <h2 className="font-semibold">Snapshots</h2>
        <div className="flex flex-wrap gap-2">
          <Input
            className="max-w-sm"
            aria-label="Snapshot name"
            placeholder="Snapshot name"
            value={name}
            maxLength={64}
            onChange={(e) => label(e.target.value)}
          />
          <Button variant="outline" disabled={busy || !name.trim()} onClick={() => act("snapshot")}>
            Save snapshot
          </Button>
        </div>
        <Compare items={r.snapshots} />
      </section>
      <section className={panel}>
        <h2 className="font-semibold">History & notes</h2>
        <div className="flex flex-wrap gap-2">
          <Input
            className="max-w-lg"
            aria-label="Change note"
            placeholder="Add a non-sensitive note"
            value={note}
            maxLength={500}
            onChange={(e) => write(e.target.value)}
          />
          <Button variant="outline" disabled={busy || !note.trim()} onClick={() => act("note")}>
            Add note
          </Button>
        </div>
        <ol className="space-y-2 text-sm">
          {r.history.map((e, i) => (
            <li className="border-l-2 pl-3" key={i}>
              <p className={muted}>
                {new Date(e.at).toLocaleString()} · {e.actor ? "User #" + e.actor : "System"}
              </p>
              {e.label}
              {e.note && `: ${e.note}`}
            </li>
          ))}
        </ol>
        {r.events.length > 0 && (
          <details>
            <summary className="cursor-pointer">Batch events</summary>
            {r.events.map((e, i) => (
              <p key={i} className="text-sm mt-2">
                {e}
              </p>
            ))}
          </details>
        )}
      </section>
    </div>
  );
}
