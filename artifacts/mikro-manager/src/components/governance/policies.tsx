import { useEffect, useState } from "react";
import { Link } from "wouter";
import {
  managePolicy,
  useListGoldenConfigs,
  useListRouters,
  useGetPolicyHistory,
  type CompliancePolicy,
  type ComplianceDefinition,
  type PolicyFinding,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useConfirm } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { selectStyle } from "@/components/fleet/health-lists";
import { formatDate } from "@/lib/utils";
export function Findings({
  rows,
  device,
  historical = false,
}: {
  rows: PolicyFinding[];
  device?: number;
  historical?: boolean;
}) {
  const [filter, set] = useState("all");
  const [, tick] = useState(0);
  const now = Date.now();
  const current = historical
    ? rows
    : rows.map((f) =>
        f.status === "exempt" && !(Date.parse(f.validUntil ?? "") > now)
          ? { ...f, status: "unknown", evidence: "Exception ended or unavailable. Recheck the policy." }
          : f,
      );
  const next = current.reduce(
    (at, f) => (!historical && f.status === "exempt" ? Math.min(at, Date.parse(f.validUntil!)) : at),
    Infinity,
  );
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const refresh = () => tick((n) => n + 1);
    const timer = window.setTimeout(refresh, Math.min(next - Date.now(), 2147483647));
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [next, now]);
  const items = current.filter(
    (x) => (!device || x.routerId === device) && (filter === "all" || filter === x.status),
  );
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-3 items-center">
        <select
          aria-label="Finding status"
          className={selectStyle}
          value={filter}
          onChange={(e) => set(e.target.value)}
        >
          {["all", "unknown", "noncompliant", "exempt", "compliant"].map((k) => (
            <option key={k} value={k}>
              {k === "all" ? "All results" : k}
            </option>
          ))}
        </select>
        <span role="status">{items.length} results</span>
        {!!device && (
          <Link className="underline" href="/governance?tab=findings">
            All devices
          </Link>
        )}
      </div>
      {items.map((f, i) => (
        <Card key={f.id ?? i} className="glass-panel p-4 space-y-2 text-sm break-words">
          <div className="flex flex-wrap justify-between gap-2">
            <Link href={`/routers/${f.routerId}`} className="font-semibold underline">
              {f.name}
            </Link>
            <strong
              className={
                ["noncompliant", "unknown"].includes(f.status)
                  ? "text-amber-400 capitalize"
                  : "text-primary capitalize"
              }
            >
              {f.status}
            </strong>
          </div>
          <p>{f.evidence}</p>
          <p className="text-muted-foreground">
            {f.policy && `${f.policy} · revision ${f.revision} · `}
            {f.backupId && `Backup #${f.backupId} · `}
            {f.checkedAt && formatDate(f.checkedAt)}
            {f.validUntil && ` · Valid until ${formatDate(f.validUntil)}`}
          </p>
          {f.policyId && (
            <Link className="underline" href={`/governance?tab=history&policy=${f.policyId}`}>
              Policy history
            </Link>
          )}
        </Card>
      ))}
    </div>
  );
}
export function History({ policy }: { policy: number }) {
  const { data, isError } = useGetPolicyHistory();
  if (isError) return <p role="alert">History unavailable</p>;
  return data ? (
    <>
      <p className="text-sm">
        Latest 500 authorized checks, including previous revisions. Results reflect the time of each check.
      </p>
      <Findings historical rows={data.filter((x) => !policy || policy === x.policyId)} />
    </>
  ) : (
    <p>Loading checks…</p>
  );
}
const fields = (v: string) =>
  v
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
const blank: ComplianceDefinition = {
  name: "",
  goldenId: 0,
  maxAgeHours: 24,
  ignore: [],
  required: [],
  exceptions: [],
};
export function Policies({
  policies,
  focus,
  onCompleted,
}: {
  policies: CompliancePolicy[];
  focus?: CompliancePolicy;
  onCompleted?: (notice: string) => void;
}) {
  const { data: configs = [] } = useListGoldenConfigs(),
    { data: devices = [] } = useListRouters();
  const client = useQueryClient(),
    confirm = useConfirm();
  const [editing, setEditing] = useState<CompliancePolicy | undefined>(focus),
    [form, set] = useState(focus?.definition ?? blank),
    [required, setRequired] = useState(focus?.definition.required.join(", ") ?? ""),
    [ignore, setIgnore] = useState(focus?.definition.ignore.join(", ") ?? ""),
    [preview, setPreview] = useState<PolicyFinding[]>(),
    [status, message] = useState(""),
    [busy, setBusy] = useState(false);
  function reset(p?: CompliancePolicy) {
    setEditing(p);
    set(p?.definition ?? blank);
    setRequired(p?.definition.required.join(", ") ?? "");
    setIgnore(p?.definition.ignore.join(", ") ?? "");
    setPreview(undefined);
    message("");
  }
  async function run(action: string, p?: CompliancePolicy) {
    if (
      action === "retire" &&
      !(await confirm({
        title: "Retire policy?",
        description: "Stop new checks but preserve the decision history.",
        confirmLabel: "Retire",
      }))
    )
      return;
    setBusy(true);
    message("");
    try {
      const data = await managePolicy({
        id: p?.id,
        revision: p?.revision,
        action,
        definition: ["preview", "save"].includes(action)
          ? { ...form, ignore: fields(ignore), required: fields(required) }
          : undefined,
      });
      if (action === "preview") setPreview(data);
      else {
        if (focus && (action === "save" || action === "retire")) {
          // A linked revision no longer exists; do not retarget this form.
          onCompleted?.(action === "save" ? "Policy saved and evaluated." : "Policy retired.");
          await client.invalidateQueries();
          return;
        }
        await client.invalidateQueries();
        if (action === "save" || p?.id === editing?.id) reset();
        message(
          action === "check"
            ? `Checked ${data.length} devices.`
            : action === "save"
              ? "Policy saved and evaluated."
              : "Policy retired.",
        );
      }
    } catch (e) {
      message(e instanceof Error ? e.message : "Check policy inputs.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="space-y-4 text-sm">
      <p>
        Compare stored backups against an approved{" "}
        <Link className="underline" href="/drift">
          golden configuration
        </Link>
        . Policies do not run scripts or repair devices.
      </p>
      {policies
        .filter((p) => !p.retiredAt)
        .map((p) => (
          <Card key={p.id} className="glass-panel p-4 space-y-2">
            <strong>
              {p.definition.name} · revision {p.revision} · policy #{p.id}
            </strong>
            <div className="flex gap-2 flex-wrap">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => reset(p)}>
                Edit policy
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run("check", p)}>
                Check now
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run("retire", p)}>
                Retire
              </Button>
            </div>
          </Card>
        ))}
      <p role="status">{status}</p>
      {(!focus || editing) && (
        <Card className="glass-panel p-5">
          <fieldset disabled={busy} onChange={() => setPreview(undefined)} className="grid gap-4 min-w-0">
            <h2 className="text-lg font-semibold">{editing ? "Edit policy" : "New compliance policy"}</h2>
            <label>
              Policy name
              <Input
                value={form.name}
                maxLength={90}
                onChange={(e) => set({ ...form, name: e.target.value })}
              />
            </label>
            <label>
              Baseline
              <select
                className={selectStyle + " block w-full"}
                value={form.goldenId}
                onChange={(e) => set({ ...form, goldenId: +e.target.value })}
              >
                <option value={0}>Choose golden configuration</option>
                {configs.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} · {g.groupName}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Maximum backup age in hours
              <Input
                type="number"
                min="1"
                max="8760"
                value={form.maxAgeHours}
                onChange={(e) => set({ ...form, maxAgeHours: +e.target.value })}
              />
            </label>
            <div className="grid gap-3 sm:grid-cols-2">
              <label>
                Required fields
                <Input
                  value={required}
                  placeholder="name, address"
                  onChange={(e) => setRequired(e.target.value)}
                />
              </label>
              <label>
                Approved ignored fields
                <Input
                  value={ignore}
                  placeholder="comment, uptime"
                  onChange={(e) => setIgnore(e.target.value)}
                />
              </label>
            </div>
            <p className="text-muted-foreground">
              Use up to 20 comma-separated field names per list. The check compares all other fields,
              independent of drift regex rules. Saving approves these exceptions.
            </p>
            {form.exceptions.map((x, i) => {
              function update(p: Partial<typeof x>) {
                set({ ...form, exceptions: form.exceptions.map((y) => (x === y ? { ...y, ...p } : y)) });
              }
              return (
                <div className="grid gap-3 rounded-lg border p-3 min-w-0" key={i}>
                  <label>
                    Exempt device
                    <select
                      className={selectStyle + " w-full"}
                      value={x.id}
                      onChange={(e) => update({ id: +e.target.value })}
                    >
                      <option value={0}>Choose a group member</option>
                      {devices.map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Expires (UTC)
                    <Input
                      type="datetime-local"
                      value={x.until.slice(0, 16)}
                      onChange={(e) => update({ until: e.target.value ? e.target.value + ":00.000Z" : "" })}
                    />
                  </label>
                  <label>
                    Justification
                    <Input
                      value={x.reason}
                      maxLength={240}
                      onChange={(e) => update({ reason: e.target.value })}
                    />
                  </label>
                  <Button
                    variant="outline"
                    onClick={() => {
                      setPreview(undefined);
                      set({ ...form, exceptions: form.exceptions.filter((y) => x !== y) });
                    }}
                  >
                    Remove exception
                  </Button>
                </div>
              );
            })}
            <div className="flex gap-2 flex-wrap">
              <Button
                variant="outline"
                onClick={() => {
                  setPreview(undefined);
                  set({ ...form, exceptions: [...form.exceptions, { id: 0, until: "", reason: "" }] });
                }}
              >
                Add exception
              </Button>
              <Button variant="outline" onClick={() => run("preview", editing)}>
                Preview results
              </Button>
              <Button disabled={!preview} onClick={() => run("save", editing)}>
                Save policy
              </Button>
              {editing && (
                <Button variant="ghost" onClick={() => reset()}>
                  Cancel edit
                </Button>
              )}
            </div>
            {preview && <Findings rows={preview} />}
          </fieldset>
        </Card>
      )}
    </div>
  );
}
