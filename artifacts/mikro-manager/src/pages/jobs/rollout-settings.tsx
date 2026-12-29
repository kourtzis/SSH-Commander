import type { JobBlueprint, MaintenanceWindow, RolloutSettings } from "@workspace/api-client-react";
import { Input } from "@/components/ui/input";

export const selectClass = "block w-full bg-background rounded-md border p-2 text-sm h-10";
const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function windowLabel(w?: MaintenanceWindow) {
  return w
    ? `${w.days.map((d) => days[d]).join(", ")} · ${w.start}–${w.end} ${w.zone}`
    : "No window restriction";
}
export function Settings({ draft, onChange }: { draft: JobBlueprint; onChange: (d: JobBlueprint) => void }) {
  const s = draft.settings,
    w = s.window;
  const patch = (p: Partial<RolloutSettings>) => onChange({ ...draft, settings: { ...s, ...p } });
  function numeric(
    title: string,
    key:
      | "canary"
      | "batchSize"
      | "delaySeconds"
      | "stopAt"
      | "timeoutSeconds"
      | "retryCount"
      | "retryBackoffSeconds",
    min: number,
    max: number,
  ) {
    const value = key in s ? s[key as "canary"] : draft[key as "retryCount"];
    return (
      <label>
        {title}
        <Input
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (key in s) patch({ [key]: v });
            else onChange({ ...draft, [key]: v });
          }}
        />
      </label>
    );
  }
  return (
    <div className="space-y-4 text-sm">
      <h2 className="text-lg font-semibold">Execution and safeguards</h2>
      <div className="grid sm:grid-cols-3 gap-3">
        {numeric("Timeout (seconds)", "timeoutSeconds", 1, 3600)}
        {numeric("Connection retries", "retryCount", 0, 10)}
        {numeric("Retry delay (seconds)", "retryBackoffSeconds", 0, 300)}
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={draft.autoConfirm}
          onChange={(e) => onChange({ ...draft, autoConfirm: e.target.checked })}
        />
        Automatically confirm known prompts
      </label>
      {!draft.autoConfirm && (
        <p className="text-muted-foreground">
          Interactive sessions wait for input and do not retry automatically.
        </p>
      )}
      <div className="grid sm:grid-cols-2 gap-3">
        <label>
          Strategy
          <select
            className={selectClass}
            value={s.strategy}
            onChange={(e) => patch({ strategy: e.target.value as RolloutSettings["strategy"] })}
          >
            <option value="parallel">All at once</option>
            <option value="sequential">One device at a time</option>
            <option value="staged">Staged with canary</option>
          </select>
        </label>
        {numeric("Stop at this many failures", "stopAt", 1, 5000)}
        {s.strategy === "staged" && (
          <>
            {numeric("Canary size", "canary", 1, 100)}
            {numeric("Later batch size", "batchSize", 1, 250)}
          </>
        )}
        {s.strategy !== "parallel" && (
          <>
            {numeric("Delay between batches (seconds)", "delaySeconds", 0, 86400)}
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={s.requireContinue}
                onChange={(e) => patch({ requireContinue: e.target.checked })}
              />
              Require Continue after each batch
            </label>
          </>
        )}
      </div>
      <p className="text-muted-foreground">
        Up to 20 devices run together. The cumulative failure limit stops the next dispatch, not commands
        already sent.
      </p>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={s.preBackup}
          onChange={(e) => patch({ preBackup: e.target.checked })}
        />
        Require a successful backup before changes
      </label>
      <div className="grid sm:grid-cols-2 gap-3">
        <label>
          Required output text (optional)
          <Input
            maxLength={250}
            value={s.validateContains}
            onChange={(e) => patch({ validateContains: e.target.value })}
          />
        </label>
        <label>
          Notify through alert rules
          <select
            value={s.notify}
            className={selectClass}
            onChange={(e) => patch({ notify: e.target.value as RolloutSettings["notify"] })}
          >
            <option value="failures">Failures only</option>
            <option value="all">All outcomes</option>
            <option value="none">None</option>
          </select>
        </label>
      </div>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={!!w}
          onChange={(e) =>
            patch({
              window: e.target.checked
                ? {
                    zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                    days: [1, 2, 3, 4, 5],
                    start: "22:00",
                    end: "06:00",
                  }
                : undefined,
            })
          }
        />
        Limit starts to a maintenance window
      </label>
      {w && (
        <fieldset className="space-y-3 rounded-md border p-4">
          <legend>Allowed start days</legend>
          <div className="flex flex-wrap gap-3">
            {days.map((name, i) => (
              <label key={name}>
                <input
                  type="checkbox"
                  checked={w.days.includes(i)}
                  onChange={(e) =>
                    patch({
                      window: {
                        ...w,
                        days: e.target.checked ? [...w.days, i] : w.days.filter((d) => d !== i),
                      },
                    })
                  }
                />{" "}
                {name}
              </label>
            ))}
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <label>
              IANA time zone
              <Input
                list="zones"
                value={w.zone}
                onChange={(e) => patch({ window: { ...w, zone: e.target.value } })}
              />
              <datalist id="zones">
                {["UTC", ...Intl.supportedValuesOf("timeZone")].map((z) => (
                  <option key={z} value={z} />
                ))}
              </datalist>
            </label>
            <label>
              Opens
              <Input
                type="time"
                value={w.start}
                onChange={(e) => patch({ window: { ...w, start: e.target.value } })}
              />
            </label>
            <label>
              Closes
              <Input
                type="time"
                value={w.end}
                onChange={(e) => patch({ window: { ...w, end: e.target.value } })}
              />
            </label>
          </div>
          <p className="text-muted-foreground">
            {w.start > w.end ? "Closes the next day. " : ""}No batch starts at or after closing. Skipped
            changes are not retried.
          </p>
        </fieldset>
      )}
    </div>
  );
}
