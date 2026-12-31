import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  useListJobTemplates,
  useListSnippets,
  saveJobTemplate,
  retireJobTemplate,
  previewTemplateRun,
  startTemplateRun,
  getListJobTemplatesQueryKey,
  getListJobsQueryKey,
  getListSchedulesQueryKey,
  type TargetPreview,
  type BlueprintDraft,
  type JobBlueprint,
  type JobBlueprintRecord,
  type JobVariable,
} from "@workspace/api-client-react";
import { ScriptBuilder, buildCombinedScript, type ScriptBlock } from "@/components/script-builder";
import { TargetSelector } from "@/components/fleet/target-selector";
import { useConfirm } from "@/components/confirm-dialog";
import { useTemplateHandoff } from "@/contexts/job-navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Settings, windowLabel, selectClass } from "./rollout-settings";
import { TemplateImpact } from "./template-impact";

const empty: JobBlueprint = {
  name: "",
  scriptCode: "",
  targetRouterIds: [],
  targetGroupIds: [],
  inputs: [],
  timeoutSeconds: 30,
  retryCount: 0,
  retryBackoffSeconds: 5,
  autoConfirm: true,
  settings: {
    strategy: "staged",
    canary: 1,
    batchSize: 5,
    stopAt: 1,
    requireContinue: true,
    delaySeconds: 0,
    preBackup: false,
    validateContains: "",
    notify: "failures",
  },
};
const card = "glass-panel border p-4 sm:p-6 rounded-xl space-y-4 min-w-0";
const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
function inputs(script: string, previous: JobVariable[]) {
  const tags = new Set(Array.from(script.matchAll(/\{\{([A-Za-z][A-Za-z0-9_]{0,39})\}\}/g), (m) => m[1]));
  return Array.from(tags, (name) => previous.find((i) => i.name === name) ?? { name, kind: "text" as const });
}
function Editor({
  initial,
  onSave,
  onBack,
}: {
  initial: BlueprintDraft;
  onSave: (row: JobBlueprintRecord) => void;
  onBack: () => void;
}) {
  const [d, set] = useState(initial.definition),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [blocks, setBlocks] = useState<ScriptBlock[]>(
    d.scriptCode ? [{ instanceId: "source", type: "code", code: d.scriptCode }] : [],
  );
  const { data: snippets = [] } = useListSnippets();
  const vars = inputs(d.scriptCode, d.inputs);
  async function save() {
    setBusy(true);
    setError("");
    try {
      onSave(await saveJobTemplate({ ...initial, definition: { ...d, inputs: vars } }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset className="grid gap-5 min-w-0" disabled={busy}>
      <div className={card}>
        <h2 className="font-semibold text-lg">
          {initial.id ? `Edit revision ${initial.revision}` : "New template"}
        </h2>
        <label className="block text-sm">
          Template name
          <Input value={d.name} onChange={(e) => set({ ...d, name: e.target.value })} maxLength={120} />
        </label>
        <ScriptBuilder
          blocks={blocks}
          onChange={(next) => {
            setBlocks(next);
            set({ ...d, scriptCode: buildCombinedScript(next) });
          }}
          snippets={snippets}
        />
        <p className="text-sm text-muted-foreground">
          Use {"{{name}}"} in your script to create a typed input. Values are saved in job history. Do not
          enter secrets.
        </p>
        {vars.map((v) => (
          <label key={v.name} className="grid sm:grid-cols-2 gap-2 text-sm items-center">
            {v.name}
            <select
              className={selectClass}
              value={v.kind}
              onChange={(e) =>
                set({
                  ...d,
                  inputs: vars.map((x) =>
                    x === v ? { ...x, kind: e.target.value as JobVariable["kind"] } : x,
                  ),
                })
              }
            >
              <option value="text">Text token</option>
              <option value="number">Number</option>
              <option value="boolean">True or false</option>
              <option value="ip">IP address</option>
            </select>
          </label>
        ))}
      </div>
      <div className={card}>
        <h2 className="font-semibold text-lg">Targets</h2>
        <TargetSelector
          selectedRouterIds={d.targetRouterIds}
          selectedGroupIds={d.targetGroupIds}
          onChange={(targetRouterIds, targetGroupIds) => set({ ...d, targetRouterIds, targetGroupIds })}
        />
      </div>
      <div className={card}>
        <Settings draft={d} onChange={set} />
      </div>
      {initial.id && initial.revision && (
        <TemplateImpact templateId={initial.id} revision={initial.revision} action="save" />
      )}
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={save}>Save template</Button>
        <Button variant="outline" onClick={onBack}>
          Discard edits
        </Button>
      </div>
    </fieldset>
  );
}
function Review({ row, onBack }: { row: JobBlueprintRecord; onBack: () => void }) {
  const query = useQueryClient(),
    [, navigate] = useLocation();
  const { id, revision, definition: d } = row;
  const [values, setValues] = useState<Record<string, string>>({}),
    [when, setWhen] = useState(""),
    [interval, setInterval] = useState("");
  const [plan, setPlan] = useState<TargetPreview>(),
    [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function preview() {
    setBusy(true);
    setError("");
    setPlan(undefined);
    try {
      setRequestId(crypto.randomUUID());
      setPlan(await previewTemplateRun(id, { revision, values }));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function launch() {
    if (!plan || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await startTemplateRun(id, {
        revision,
        values,
        fingerprint: plan.fingerprint,
        requestId,
        scheduledAt: when ? new Date(when).toISOString() : undefined,
        intervalMinutes: when && interval ? Number(interval) : undefined,
      });
      for (const queryKey of [getListJobsQueryKey(), getListSchedulesQueryKey()])
        void query.invalidateQueries({ queryKey });
      navigate(
        "reviewId" in result ? "/governance" : result.scheduleId ? "/scheduler" : `/jobs/${result.id}`,
      );
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  const s = d.settings;
  return (
    <fieldset className={card} disabled={busy}>
      <h2 className="font-semibold text-xl break-words">
        {d.name} · Revision {revision}
      </h2>
      <p>
        {s.strategy === "staged"
          ? `Canary ${s.canary}, then ${s.batchSize} at a time`
          : s.strategy === "sequential"
            ? "One device at a time"
            : "All at once"}{" "}
        · Stop at {s.stopAt} failures
        {s.strategy !== "parallel" &&
          ` · ${s.delaySeconds}s delay${s.requireContinue ? " · Continue required" : ""}`}
      </p>
      <p className="text-sm text-muted-foreground">
        {windowLabel(s.window)} · {s.preBackup ? "Backup required" : "No backup"} ·{" "}
        {d.autoConfirm ? "Auto-confirm" : "Interactive"} · {d.timeoutSeconds}s timeout ·{" "}
        {d.autoConfirm ? d.retryCount : 0} retries · Alerts: {s.notify}
        {s.validateContains && ` · Expect: ${s.validateContains}`}
      </p>
      {d.inputs.length > 0 && (
        <p className="text-sm">
          Text tokens accept letters, digits and . _ : @ / - only. Do not enter secrets.
        </p>
      )}
      {d.inputs.map((v) => (
        <label key={v.name} className="block">
          {v.name} ({v.kind})
          <Input
            maxLength={250}
            value={Object.hasOwn(values, v.name) ? values[v.name] : ""}
            onChange={(e) => {
              setPlan(undefined);
              setValues({ ...values, [v.name]: e.target.value });
            }}
          />
        </label>
      ))}
      <div className="grid sm:grid-cols-2 gap-3 text-sm">
        <label>
          Start (local time, blank for now)
          <Input
            type="datetime-local"
            value={when}
            onChange={(e) => {
              setWhen(e.target.value);
              setPlan(undefined);
            }}
          />
        </label>
        {when && (
          <label>
            Repeat every N minutes (blank for once)
            <Input
              type="number"
              min={5}
              max={525600}
              value={interval}
              onChange={(e) => {
                setInterval(e.target.value);
                setPlan(undefined);
              }}
            />
          </label>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={onBack}>
          Back to templates
        </Button>
        <Button onClick={preview}>Preview run</Button>
      </div>
      {plan && (
        <div className="space-y-3">
          <h3 className="font-semibold" role="status">
            {plan.devices.length} devices in dispatch order
          </h3>
          <ol className="list-decimal pl-7 max-h-56 overflow-auto text-sm">
            {plan.devices.map((device) => (
              <li key={device.id}>
                {device.name} · {device.ipAddress}
              </li>
            ))}
          </ol>
          <pre className="rounded-md bg-black/30 p-3 text-sm whitespace-pre-wrap break-words max-h-64 overflow-auto">
            {plan.script}
          </pre>
          {when ? (
            <p>
              First run: {new Date(when).toLocaleString()}.{" "}
              {interval ? `Repeats every ${interval} minutes.` : "Runs once."} Changes to the reviewed targets
              will block dispatch.
            </p>
          ) : (
            !plan.windowOpen && <p role="alert">Outside maintenance window. Choose a scheduled start.</p>
          )}
          <Button disabled={!when && !plan.windowOpen} onClick={launch}>
            {when ? "Confirm schedule" : "Confirm and start"}
          </Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </fieldset>
  );
}
// The impact list is a step of its own. The existing confirmation still
// decides whether to retire, with or without a completed check.
function Retire({
  row,
  onReload,
  onRetired,
  onBack,
}: {
  row: JobBlueprintRecord;
  onReload: () => void;
  onRetired: () => Promise<void>;
  onBack: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const confirm = useConfirm();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  async function retire() {
    setError("");
    if (
      !(await confirm({
        title: "Retire template?",
        description:
          "Existing jobs and schedules keep their snapshots. Disable schedules separately in Scheduler.",
        confirmLabel: "Retire",
        variant: "destructive",
      }))
    )
      return;
    setBusy(true);
    try {
      await retireJobTemplate(row.id);
      await onRetired();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  return (
    <div className="grid gap-5 min-w-0">
      <h2 className="font-semibold text-xl break-words" tabIndex={-1} ref={title}>
        Retire {row.definition.name} · Revision {row.revision}
      </h2>
      <TemplateImpact
        templateId={row.id}
        revision={row.revision}
        action="retire"
        onReload={() => {
          title.current?.focus();
          onReload();
        }}
      />
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button variant="destructive" disabled={busy} onClick={retire}>
          Retire template
        </Button>
        <Button variant="outline" disabled={busy} onClick={onBack}>
          Back to templates
        </Button>
      </div>
    </div>
  );
}
export default function Templates() {
  const {
    data: rows = [],
    isLoading,
    isError,
    isSuccess,
    isFetchedAfterMount,
    refetch,
  } = useListJobTemplates({ query: { queryKey: getListJobTemplatesQueryKey(), staleTime: 0 } });
  const handoff = useTemplateHandoff();
  const [draft, setDraft] = useState<BlueprintDraft | undefined>(() =>
    handoff ? { definition: { ...empty, ...handoff } } : undefined,
  );
  const [review, setReview] = useState<JobBlueprintRecord>(),
    [retireId, setRetireId] = useState<number>();
  // Follow the live row, so a reload also moves the check to its new revision.
  const retiring = rows.find((row) => row.id === retireId);
  const heading = useRef<HTMLHeadingElement>(null),
    returnTo = useRef<number>(undefined);
  // ?edit=<id> opens one template's editor, once and from a fresh read. Drop it
  // from the address so that closing the editor or reloading shows the list.
  const linked = new URLSearchParams(useSearch()).get("edit");
  const [, navigate] = useLocation();
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    if (linked === null || !isSuccess || !isFetchedAfterMount) return;
    const row = rows.find((template) => String(template.id) === linked);
    if (row) setDraft(row);
    setUnavailable(!row);
    navigate("/jobs/templates", { replace: true });
  }, [linked, isSuccess, isFetchedAfterMount, rows, navigate]);
  return (
    <div className="max-w-4xl mx-auto space-y-5 pb-16">
      <Link className="text-sm underline" href="/jobs">
        Batch Jobs
      </Link>
      <div className="flex flex-wrap justify-between gap-3 items-center">
        <h1 className="text-3xl font-bold" tabIndex={-1} ref={heading}>
          Job Templates
        </h1>
        {!draft && !review && !retiring && (
          <Button onClick={() => setDraft({ definition: empty })}>New template</Button>
        )}
      </div>
      {draft ? (
        <Editor
          initial={draft}
          onSave={(row) => {
            void refetch();
            setDraft(undefined);
            setReview(row);
          }}
          onBack={() => {
            void refetch();
            setDraft(undefined);
          }}
        />
      ) : review ? (
        <Review row={review} onBack={() => setReview(undefined)} />
      ) : retiring ? (
        <Retire
          key={retiring.id}
          row={retiring}
          onReload={() => void refetch()}
          onRetired={async () => {
            await refetch();
            setRetireId(undefined);
            heading.current?.focus();
          }}
          onBack={() => {
            void refetch();
            returnTo.current = retiring.id;
            setRetireId(undefined);
          }}
        />
      ) : (
        <>
          <p className="text-muted-foreground">
            Reuse scripts, preview current targets and schedule staged changes. Each run keeps its own
            revision.
          </p>
          {unavailable && (
            <p role="alert">
              That template is not available. It may have been retired or belong to another account.
            </p>
          )}
          {isLoading ? (
            "Loading templates…"
          ) : isError ? (
            <p role="alert">Could not load templates.</p>
          ) : (
            !rows.length && (
              <div className={card}>Create your first template or use “Plan rollout” in New Job.</div>
            )
          )}
          {rows.map((row) => (
            <article key={row.id} className={card}>
              <h2 className="font-semibold text-lg break-words">
                {row.definition.name} · Revision {row.revision}
              </h2>
              <p className="text-sm text-muted-foreground">
                {row.definition.settings.strategy} · {windowLabel(row.definition.settings.window)}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setReview(row)}>Run or schedule</Button>
                <Button variant="outline" onClick={() => setDraft(row)}>
                  Edit
                </Button>
                <Button
                  variant="outline"
                  onClick={() =>
                    setDraft({ definition: { ...row.definition, name: `${row.definition.name} copy` } })
                  }
                >
                  Duplicate
                </Button>
                <Button
                  variant="ghost"
                  ref={(el) => {
                    if (!el || returnTo.current !== row.id) return;
                    returnTo.current = undefined;
                    el.focus();
                  }}
                  onClick={() => setRetireId(row.id)}
                >
                  Retire
                </Button>
              </div>
            </article>
          ))}
        </>
      )}
    </div>
  );
}
