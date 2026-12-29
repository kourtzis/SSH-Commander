import { useState } from "react";
import { useLocation } from "wouter";
import {
  previewRunbook,
  submitRunbook,
  type BookVersion,
  type JobBlueprintRecord,
  type Proposal,
} from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { muted, panel, problem, ProposalView } from "./shared";
export function Launch({
  book,
  template,
  source,
  close,
}: {
  book: BookVersion;
  template?: JobBlueprintRecord;
  source?: number;
  close: () => void;
}) {
  const b = book.definition,
    [values, update] = useState<Record<string, string>>({}),
    [plan, set] = useState<Proposal>(),
    [busy, spin] = useState(false),
    [error, warn] = useState(""),
    [, go] = useLocation(),
    [when, schedule] = useState(""),
    [key, request] = useState("");
  const x = { bookId: book.id, values, sourceId: source };
  const act = async (start: boolean) => {
    warn("");
    spin(true);
    try {
      if (start && plan) {
        const r = await submitRunbook({
          ...x,
          requestKey: key,
          due: when ? new Date(when).toISOString() : undefined,
          fingerprint: plan.fingerprint,
        });
        go(`/changes/${r.id}`);
      } else {
        set(undefined);
        request(
          Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, "0")).join(
            "",
          ),
        );
        set(await previewRunbook(x));
      }
    } catch (e) {
      warn(problem(e));
    } finally {
      spin(false);
    }
  };
  const blocked = plan?.devices.some(
    (r) =>
      (b.steps.includes("health") && r.health !== "reachable") || (b.checkPolicy && r.policy !== "passed"),
  );
  return (
    <div className="space-y-4">
      <section className={panel}>
        <div className="flex flex-wrap justify-between gap-2">
          <h2 className="font-semibold text-lg">
            {b.title} · v{book.version}
          </h2>
          <Button variant="outline" onClick={close}>
            Back to library
          </Button>
        </div>
        {book.configuration && (
          <details>
            <summary className="cursor-pointer text-sm">Saved configuration · r{b.revision}</summary>
            <pre className="rounded-md bg-muted p-3 mt-2 text-sm break-all whitespace-pre-wrap">
              {book.configuration.scriptCode}
            </pre>
          </details>
        )}
        {(!template || template.revision !== b.revision) && (
          <p role="alert">
            The linked template was changed or retired. Duplicate this runbook and bind a current revision.
          </p>
        )}
        {source && (
          <p className="border-l-2 border-amber-500 pl-3">
            Recovery for change #{source}. Choose corrective values. Only original targets are allowed; this
            creates a new request and never restores automatically.
          </p>
        )}
        <p className={muted}>
          Template #{b.templateId} r{b.revision} ·{" "}
          {b.steps.includes("health") ? `Reachable in the last ${b.age} minutes` : "No reachability gate"} ·{" "}
          {b.checkPolicy ? "Compliance required" : "Compliance advisory"} · On check failure: {b.failure}.{" "}
          {b.verifyBackup ? "Verify from a new export." : ""}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          {b.bindings.map((v) =>
            v.source === "input" ? (
              <label key={v.name}>
                {v.name} · {template?.definition.inputs.find((i) => i.name === v.name)?.kind}
                <Input
                  autoComplete="off"
                  maxLength={100}
                  disabled={busy}
                  value={values[v.name] ?? ""}
                  onChange={(e) => {
                    set(undefined);
                    update({ ...values, [v.name]: e.target.value });
                  }}
                />
              </label>
            ) : (
              <p className={muted} key={v.name}>
                {v.name} ← inventory {v.source} (locked)
              </p>
            ),
          )}
        </div>
        <p className={muted}>Non-secret values only. Preview uses saved observations and starts no work.</p>
        <Button disabled={busy || !template || template.revision !== b.revision} onClick={() => act(false)}>
          Preview {source ? "recovery" : "change"}
        </Button>
      </section>
      {plan && (
        <>
          <ProposalView plan={plan} />
          <section className={panel}>
            {blocked && (
              <p role="status">
                Current evidence fails a gate. The path will{" "}
                {b.failure === "hold" ? "pause for a manual retry" : "stop"} if this is still true at start.
              </p>
            )}
            <label className="block max-w-sm">
              Start time (local, blank for now)
              <Input type="datetime-local" value={when} onChange={(e) => schedule(e.target.value)} />
            </label>
            <p className={muted}>
              Submitting starts checks{b.steps.includes("backup") ? " and read-only backups" : ""} at the
              chosen time. Configuration waits for approval and release.
            </p>
            <Button
              disabled={busy || !!plan.missing.length || (!when && !plan.windowOpen)}
              onClick={() => act(true)}
            >
              {when ? "Schedule request" : source ? "Request recovery" : "Submit for review"}
            </Button>
          </section>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
