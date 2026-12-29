import { useState } from "react";
import { Link } from "wouter";
import {
  saveRunbook,
  type BookVersion,
  type BookDraft,
  type JobBlueprintRecord,
  type BookBinding,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { panel, muted, problem, textLink } from "./shared";
import { selectClass, windowLabel } from "../jobs/rollout-settings";
const option = (t?: JobBlueprintRecord) => ({
  templateId: t?.id ?? 0,
  revision: t?.revision ?? 0,
  bindings: t?.definition.inputs.map((i) => ({ name: i.name, source: "input" as const })) ?? [],
});
export function Editor({
  book,
  duplicate,
  templates,
  onSave,
  close,
}: {
  book?: BookVersion;
  duplicate: boolean;
  templates: JobBlueprintRecord[];
  onSave: (r: BookVersion) => void;
  close: () => void;
}) {
  const [b, set] = useState<BookDraft>(
    book
      ? { ...book.definition, title: (duplicate ? "Copy of " : "") + book.definition.title }
      : {
          title: "",
          ...option(templates[0]),
          steps: ["health", "backup", "review", "change", "validate", "notify", "stop"],
          verifyBackup: true,
          failure: "hold",
          age: 60,
          checkPolicy: false,
        },
  );
  const [error, warn] = useState(""),
    [busy, spin] = useState(false);
  const t = templates.find((x) => x.id === b.templateId),
    d = t?.definition;
  const patch = (p: Partial<BookDraft>) => {
    warn("");
    set({ ...b, ...p });
  };
  const sequence: BookDraft["steps"] = ["health", "backup", "review", "change", "validate", "notify", "stop"];
  const write = async () => {
    spin(true);
    try {
      onSave(await saveRunbook({ baseId: duplicate ? undefined : book?.id, definition: b }));
    } catch (e) {
      warn(problem(e));
    } finally {
      spin(false);
    }
  };
  return (
    <section className={panel}>
      <h2 className="text-lg font-semibold">{book && !duplicate ? "New version" : "New runbook"}</h2>
      <div className="grid gap-4 md:grid-cols-2">
        <label>
          Runbook name
          <Input autoFocus maxLength={90} value={b.title} onChange={(e) => patch({ title: e.target.value })} />
        </label>
        <label>
          Configuration template
          <select
            className={selectClass}
            value={b.templateId}
            onChange={(e) => patch(option(templates.find((x) => x.id === +e.target.value)))}
          >
            {!t && <option value={b.templateId}>Choose a template</option>}
            {templates.map((x) => (
              <option key={x.id} value={x.id}>
                {x.definition.name} · r{x.revision}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className={muted}>
        <Link href="/jobs/templates" className={textLink}>
          Create or edit Job Templates
        </Link>{" "}
        to set devices, Smart Groups, rollout and maintenance window. Use non-secret settings only.
      </p>
      <details open={!templates.length}>
        <summary className="cursor-pointer text-sm font-medium">Supported settings and example</summary>
        <p className={muted}>
          One directive per line. For example, define a text input called node and bind it to the device name.
          Configuration runbooks support MikroTik RouterOS only.
        </p>
        <pre className="overflow-x-auto p-3 text-sm bg-muted rounded-lg">
          {
            "/system identity set name={{node}}\n/system clock set time-zone-name=Europe/Athens\n/system ntp client set enabled=yes\n/ip dns set servers={{address}}"
          }
        </pre>
      </details>
      {t && b.revision !== t.revision && (
        <Button variant="outline" onClick={() => patch(option(t))}>
          Bind current revision {t.revision}
        </Button>
      )}
      {d && (
        <>
          <p className="text-sm">
            {d.targetRouterIds.length} direct · {d.targetGroupIds.length} groups · {d.settings.strategy} ·{" "}
            {windowLabel(d.settings.window)}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            {b.bindings.map((v, i) => (
              <label key={v.name}>
                {v.name} · {d.inputs.find((x) => x.name === v.name)?.kind}
                <select
                  className={selectClass}
                  value={v.source}
                  onChange={(e) =>
                    patch({
                      bindings: b.bindings.map((x, j) =>
                        i === j ? { ...x, source: e.target.value as BookBinding["source"] } : x,
                      ),
                    })
                  }
                >
                  {["input", "name", "id", "site", "address", "model"].map((k) => (
                    <option key={k} value={k}>
                      {k === "input" ? "Ask at preview" : `Protected inventory · ${k}`}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
        </>
      )}
      <fieldset className="space-y-3">
        <legend className="font-semibold">Ordered steps</legend>
        <p className={muted}>Required gates stay in order. A failed check never advances to a write.</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {sequence.map((k, i) => (
            <label key={k} className="flex min-h-11 items-center gap-2 rounded-md border p-3 text-sm">
              <input
                type="checkbox"
                className="size-4"
                disabled={["review", "change", "validate"].includes(k)}
                checked={b.steps.includes(k)}
                onChange={(e) =>
                  patch({ steps: sequence.filter((x) => (x === k ? e.target.checked : b.steps.includes(x))) })
                }
              />
              {i + 1}.{" "}
              {
                [
                  "Check recent reachability",
                  "Capture before review",
                  "Independent review",
                  "Run staged proposal",
                  "Validate job results",
                  "Notify in Alerts",
                  "Record explicit stop",
                ][i]
              }
            </label>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <label>
            When a pre-check fails
            <select
              className={selectClass}
              value={b.failure}
              onChange={(e) => patch({ failure: e.target.value as BookDraft["failure"] })}
            >
              <option value="hold">Hold for manual retry</option>
              <option value="stop">Stop</option>
              <option value="notify">Notify and stop</option>
            </select>
          </label>
          {b.steps.includes("health") && (
            <label>
              Maximum age (minutes)
              <Input
                type="number"
                min={1}
                max={1440}
                value={b.age}
                onChange={(e) => patch({ age: +e.target.value })}
              />
            </label>
          )}
        </div>
        <label className="flex gap-2 items-center">
          <input
            type="checkbox"
            checked={b.checkPolicy}
            onChange={(e) => patch({ checkPolicy: e.target.checked })}
          />
          Require passing compliance evidence
        </label>
        <label className="flex gap-2 items-center">
          <input
            type="checkbox"
            checked={b.verifyBackup}
            onChange={(e) => patch({ verifyBackup: e.target.checked })}
          />
          Capture again and verify saved settings
        </label>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !b.title.trim() || !t || t.revision !== b.revision} onClick={write}>
          Validate and save version
        </Button>
        <Button variant="outline" onClick={close}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
