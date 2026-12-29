import { useEffect, useRef, useState } from "react";
import { previewAccess, type AccessGrant, type AccessPreview, type User } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { selectStyle } from "@/components/fleet/health-lists";
export const operationLabels: Record<string, string> = {
  view: "View inventory",
  health: "Read health",
  run: "Run scripts",
  export: "Export own runs",
  review: "Review changes",
  compliance: "Read policy results",
  terminal: "Open terminal",
};
export function AccessEditor({ user, onLinkedClose }: { user: User; onLinkedClose?: () => void }) {
  const labels = operationLabels;
  const opened = useRef(false);
  const [open, setOpen] = useState(false),
    [data, setData] = useState<AccessPreview>(),
    [grants, setGrants] = useState<AccessGrant[]>([]),
    [dirty, setDirty] = useState(false),
    [verified, setVerified] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [type, setType] = useState("device"),
    [target, setTarget] = useState(0),
    [ops, setOps] = useState(["view"]);
  async function load(action: "open" | "preview" | "save") {
    setBusy(true);
    setError("");
    if (action === "open") {
      setData(undefined);
      setOpen(true);
      setDirty(false);
      setVerified(false);
      setTarget(0);
      setOps(["view"]);
    }
    try {
      const r = await previewAccess({
        userId: user.id,
        save: action === "save",
        grants: action === "open" ? undefined : grants,
      });
      setData(r);
      setGrants(r.grants ?? []);
      setVerified(action === "preview");
      if (action === "save") setDirty(false);
    } catch {
      setError("Access could not be loaded or saved. Check the selected targets.");
    } finally {
      setBusy(false);
    }
  }
  function edit(next: AccessGrant[]) {
    setGrants(next);
    setDirty(true);
    setVerified(false);
  }
  // A link from a device opens the same unsaved preview as the Access button.
  // Never reinitialize edits on a user-list refresh or save from a URL.
  useEffect(() => {
    if (onLinkedClose && !opened.current) {
      opened.current = true;
      void load("open");
    }
  }, [onLinkedClose]);
  const choices = type === "device" ? data?.devices : data?.groups;
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => load("open")}>
        Access
      </Button>
      <Dialog open={open} onOpenChange={(next) => {
        setOpen(next);
        if (!next) onLinkedClose?.();
      }}>
        <DialogContent className="max-w-2xl max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Access for {user.username}</DialogTitle>
            <DialogDescription>
              Saving replaces legacy operator access. Grants combine across devices and groups. With no
              grants, only account settings remain.
            </DialogDescription>
          </DialogHeader>
          {error && <p role="alert">{error}</p>}
          {busy && <p role="status">Checking permissions…</p>}
          {data && (
            <fieldset disabled={busy} className="space-y-4 min-w-0 text-sm">
              <p role="status" className="text-primary">
                {dirty
                  ? verified
                    ? "Preview only · not saved"
                    : "Unsaved changes"
                  : data.grants
                    ? "Scoped access saved"
                    : "Legacy operator access"}
              </p>
              <div className="flex flex-wrap gap-2">
                <select
                  className={selectStyle}
                  aria-label="Grant scope"
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value);
                    setTarget(0);
                  }}
                >
                  <option value="device">Device</option>
                  <option value="group">Group</option>
                </select>
                <select
                  className={selectStyle + " max-w-full"}
                  aria-label="Grant target"
                  value={target}
                  onChange={(e) => setTarget(Number(e.target.value))}
                >
                  <option value={0}>Choose a target</option>
                  {choices?.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                {Object.entries(labels).map(([key, name]) => (
                  <label key={key} className="flex gap-2 items-center">
                    <input
                      type="checkbox"
                      disabled={key === "view" || (key === "terminal" && !user.canTerminal)}
                      checked={ops.includes(key)}
                      onChange={(e) =>
                        setOps(e.target.checked ? [...ops, key] : ops.filter((op) => op !== key))
                      }
                    />
                    {name}
                  </label>
                ))}
              </div>
              <p className="text-muted-foreground">
                Terminal also requires the account switch and is disabled when jobs require approval. Exports
                require Run scripts on every target.
              </p>
              <Button
                disabled={!target}
                onClick={() => {
                  edit([
                    ...grants.filter((x) => x.id !== target || x.type !== type),
                    { type, id: target, operations: ops },
                  ]);
                  setTarget(0);
                }}
              >
                Add or replace grant
              </Button>
              {grants.map((g, i) => (
                <div className="flex gap-2 items-center border-t pt-2" key={i}>
                  <div className="flex-1 min-w-0 break-words">
                    <strong>
                      {g.type} ·{" "}
                      {(g.type === "group" ? data.groups : data.devices).find((d) => d.id === g.id)?.name ??
                        "Removed target"}
                    </strong>
                    <p>{g.operations.map((op) => labels[op]).join(", ")}</p>
                  </div>
                  <Button variant="outline" onClick={() => edit(grants.filter((x) => x !== g))}>
                    Remove
                  </Button>
                </div>
              ))}
              <div className="flex gap-2 flex-wrap">
                <Button variant="outline" onClick={() => edit([])}>
                  Clear grants
                </Button>
                <Button variant="outline" onClick={() => load("preview")}>
                  Preview access
                </Button>
                <Button disabled={!dirty || !verified} onClick={() => load("save")}>
                  {grants.length ? "Save access" : "Revoke fleet access"}
                </Button>
              </div>
              {(!dirty || verified) && (
                <div className="space-y-2">
                  <h3 className="font-semibold">Effective access</h3>
                  {data.devices.map((d) => (
                    <p key={d.id}>
                      <strong>{d.name}:</strong>{" "}
                      {d.operations?.map((x) => labels[x]).join(", ") || "No access"}
                    </p>
                  ))}
                </div>
              )}
            </fieldset>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
