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
import { focusStep, muted, panel, problem, ProposalView } from "./shared";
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
      const date = when ? new Date(when) : undefined;
      if (
        date &&
        (isNaN(+date) ||
          new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) !== when.slice(0, 16))
      ) {
        warn("Choose a valid local time. This time may not exist after a clock change.");
        return;
      }
      const due = date?.toISOString();
      if (start && plan) {
        const r = await submitRunbook({
          ...x,
          requestKey: key,
          due,
          overlapToken: plan.overlapToken,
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
        set(await previewRunbook({ ...x, due }));
      }
    } catch (e) {
      if (start && [403, 409].includes((e as { status?: number }).status ?? 0)) set(undefined);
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
          <h2 className="font-semibold text-lg" tabIndex={-1} ref={focusStep}>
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
        <label className="block max-w-sm">
          Start time (local, blank for now)
          <Input
            disabled={busy}
            type="datetime-local"
            value={when}
            onChange={(e) => {
              schedule(e.target.value);
              set(undefined);
              warn("");
            }}
          />
        </label>
        <p className={muted}>
          Preview checks planned starts against visible runbook requests. Changing the start time requires a
          new preview.
        </p>
        <p className={muted}>Non-secret values only. Preview uses saved observations and starts no work.</p>
        <Button disabled={busy || !template || template.revision !== b.revision} onClick={() => act(false)}>
          Preview {source ? "recovery" : "change"}
        </Button>
      </section>
      {plan && (
        <>
          <ProposalView plan={plan} focus />
          <section className={panel}>
            {blocked && (
              <p role="status">
                Current evidence fails a gate. The path will{" "}
                {b.failure === "hold" ? "pause for a manual retry" : "stop"} if this is still true at start.
              </p>
            )}
            <OverlapWarning plan={plan} when={when} />
            <p className={muted}>
              Submitting starts checks{b.steps.includes("backup") ? " and read-only backups" : ""} at the
              chosen time. Configuration waits for approval and release.
            </p>
            <Button disabled={busy || !!plan.missing.length || !plan.windowOpen} onClick={() => act(true)}>
              {when ? "Schedule request" : source ? "Request recovery" : "Submit for review"}
            </Button>
          </section>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
function OverlapWarning({ plan, when }: { plan: Proposal; when: string }) {
  const matches = plan.overlaps ?? [];
  const format = new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const date = (iso: string) => format.format(new Date(iso));
  if (!plan.windowOpen)
    return (
      <p role="alert">This start is outside the maintenance window. Choose another time and preview again.</p>
    );
  return (
    <section aria-label="Maintenance overlap check" className="space-y-2 text-sm">
      <h3 className="font-semibold">Maintenance overlap check</h3>
      {plan.plannedEnd && (
        <p>
          {when ? date(when) : "Now"} → {date(plan.plannedEnd)} ·{" "}
          {plan.settings.window ? "until window close" : "estimated one hour"}
        </p>
      )}
      {matches.length > 0 || plan.overlapMore ? (
        <div role="alert" className="rounded-lg border border-amber-500/60 bg-amber-500/10 p-3 space-y-3">
          {matches.length > 0 && (
            <p className="font-semibold">Other scheduled requests share these devices</p>
          )}
          {matches.map((x) => (
            <article key={x.id} className="space-y-1">
              <p>
                <a
                  href={`${import.meta.env.BASE_URL}changes/${x.id}`}
                  target="_blank"
                  rel="noopener"
                  className="font-semibold underline"
                >
                  #{x.id} · {x.title}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                {x.paused ? " · Paused" : ""}
              </p>
              <p>
                {date(x.due)} → {date(x.end)}
                {x.estimated ? " · estimated" : ""}
              </p>
              <p>
                {plan.devices
                  .filter((d) => x.deviceIds.includes(d.id))
                  .map((d) => d.name + " (#" + d.id + ")")
                  .join(", ")}
              </p>
              <a
                href={`${import.meta.env.BASE_URL}changes?view=Calendar&focus=${x.id}`}
                className="underline"
                target="_blank"
                rel="noopener"
              >
                View on calendar<span className="sr-only"> for change #{x.id} (opens in a new tab)</span>
              </a>
            </article>
          ))}
          {plan.overlapMore && (
            <p>
              Only the 100 most recent matching starts were checked. Review the calendar for earlier requests.
            </p>
          )}
          <p>Choose a different start or submit anyway. The queue still controls device access.</p>
        </div>
      ) : (
        <p>No overlaps found among visible scheduled runbooks.</p>
      )}
      <p className={muted}>
        Times are local. Unrestricted starts use a one-hour estimate. This check does not reserve devices.
      </p>
    </section>
  );
}
