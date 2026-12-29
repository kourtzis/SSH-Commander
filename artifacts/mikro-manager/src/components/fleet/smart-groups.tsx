import { useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListGroupsQueryKey,
  getGetGroupsCountsQueryKey,
  getGetGroupQueryKey,
  previewSmartGroup,
  saveSmartGroup,
  type RouterGroupWithMembers,
  type SmartRule,
  type SmartFilter,
  type TargetDevice,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useAuth } from "@/contexts/auth-context";

const fields = {
  model: "Model contains",
  vendor: "Vendor contains",
  osVersion: "OS version contains",
  reachable: "Reachable",
  drift: "Drift detected",
  backupOlderDays: "Backup older than (days)",
};
const select = "rounded-md bg-background text-foreground border p-2 min-w-0 h-10";
export function SmartEditor({
  group,
  onSaved,
}: {
  group?: RouterGroupWithMembers;
  onSaved: (id: number) => void;
}) {
  const query = useQueryClient();
  const admin = useAuth().user?.role === "admin";
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [name, setName] = useState(""),
    [description, setDescription] = useState("");
  const [filter, setFilter] = useState<SmartFilter>({ match: "all", rules: [] });
  const [preview, setPreview] = useState<TargetDevice[]>();
  function change(next: SmartFilter) {
    setFilter(next);
    setPreview(undefined);
    setError("");
  }
  function rule(index: number, next: SmartRule) {
    change({ ...filter, rules: filter.rules.map((r, i) => (index === i ? next : r)) });
  }
  async function submit(save: boolean) {
    setBusy(true);
    setError("");
    try {
      if (!save) {
        setPreview((await previewSmartGroup(filter)).devices);
        return;
      }
      const row = await saveSmartGroup({ id: group?.id, name: name.trim(), description, smartRules: filter });
      await Promise.all(
        [getListGroupsQueryKey(), getGetGroupsCountsQueryKey(), getGetGroupQueryKey(row.id)].map((queryKey) =>
          query.invalidateQueries({ queryKey }),
        ),
      );
      onSaved(row.id);
      setOpen(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to apply rules.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setName(group?.name ?? "");
          setDescription(group?.description ?? "");
          change(group?.smartRules ?? { match: "all", rules: [{ field: "model", value: "" }] });
          setOpen(true);
        }}
      >
        {group ? (admin ? "Edit rules" : "View rules") : admin ? "New Smart Group" : "Preview Smart Group"}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Smart Group</DialogTitle>
            <DialogDescription>
              Membership follows the latest inventory. Use ? to match missing data. Only administrators can
              save shared groups.
            </DialogDescription>
          </DialogHeader>
          <fieldset className="grid gap-3 min-w-0" disabled={busy}>
            {admin && (
              <>
                <label>
                  Group name
                  <Input maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
                </label>
                <label>
                  Description
                  <Input
                    maxLength={500}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                </label>
              </>
            )}
            <label>
              Match{" "}
              <select
                className={select}
                value={filter.match}
                onChange={(e) => change({ ...filter, match: e.target.value as SmartFilter["match"] })}
              >
                <option value="all">all rules</option>
                <option value="any">any rule</option>
              </select>
            </label>
            {filter.rules.map(({ field, value }, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <select
                  aria-label={`Rule ${i + 1}`}
                  className={select}
                  value={field}
                  onChange={(e) =>
                    rule(i, {
                      field: e.target.value as SmartRule["field"],
                      value: ["reachable", "drift"].includes(e.target.value) ? "true" : "",
                    })
                  }
                >
                  {Object.entries(fields).map(([key, title]) => (
                    <option key={key} value={key}>
                      {title}
                    </option>
                  ))}
                </select>
                {field === "reachable" || field === "drift" ? (
                  <select
                    aria-label={`Value ${i + 1}`}
                    className={select}
                    value={value}
                    onChange={(e) => rule(i, { field, value: e.target.value })}
                  >
                    <option value="true">Yes</option>
                    <option value="false">No</option>
                    <option value="?">Unknown</option>
                  </select>
                ) : (
                  <Input
                    aria-label={`Value ${i + 1}`}
                    value={value}
                    maxLength={100}
                    onChange={(e) => rule(i, { field, value: e.target.value })}
                  />
                )}
                <Button
                  variant="ghost"
                  disabled={filter.rules.length === 1}
                  onClick={() => change({ ...filter, rules: filter.rules.filter((_, j) => j !== i) })}
                >
                  Remove
                </Button>
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={filter.rules.length >= 12}
                onClick={() => change({ ...filter, rules: [...filter.rules, { field: "model", value: "" }] })}
              >
                Add rule
              </Button>
              <Button disabled={filter.rules.some((r) => !r.value.trim())} onClick={() => submit(false)}>
                Preview matches
              </Button>
            </div>
            {preview && (
              <div role="status">
                <p>{preview.length} matching devices</p>
                <ul className="max-h-44 overflow-y-auto text-sm text-muted-foreground">
                  {preview.map((d) => (
                    <li key={d.id}>
                      {d.name} · {d.ipAddress}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            {admin && (
              <Button disabled={!name.trim() || !preview} onClick={() => submit(true)}>
                Save Smart Group
              </Button>
            )}
          </fieldset>
        </DialogContent>
      </Dialog>
    </>
  );
}
export function SmartDetails({
  group,
  onSaved,
}: {
  group: RouterGroupWithMembers;
  onSaved: (id: number) => void;
}) {
  return (
    <section className="p-5 space-y-3 overflow-y-auto">
      <h3 className="font-bold text-xl break-words">{group.name}</h3>
      <p className="text-sm text-muted-foreground">{group.description}</p>
      <SmartEditor group={group} onSaved={onSaved} />
      <p className="text-sm">
        Match {group.smartRules?.match}:{" "}
        {group.smartRules?.rules
          .map((r) => `${fields[r.field]} ${r.value === "?" ? "unknown" : r.value}`)
          .join(" · ")}
      </p>
      <h4 className="font-semibold">Live members ({group.routers.length})</h4>
      {group.routers.map((d) => (
        <Link
          key={d.id}
          className="block rounded-md border p-3 hover:border-primary"
          href={`/routers/${d.id}`}
        >
          {d.name} · {d.ipAddress}
        </Link>
      ))}
    </section>
  );
}
