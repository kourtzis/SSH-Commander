import { useRef, useState } from "react";
import {
  createGoldenConfig,
  updateGoldenConfig,
  deleteGoldenConfig,
  previewBaseline,
  useListGroups,
  type BaselineComparison,
  type GoldenConfig,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { selectStyle } from "./health-lists";

export function ChangeSummary({ value: v }: { value: BaselineComparison }) {
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-muted/30 p-4 text-sm" aria-label="Changes">
      <h3 className="font-semibold">
        {v.from ? `Revision ${v.from} → ${v.to}` : `Initial revision ${v.to}`}
      </h3>
      <div className="flex gap-2 flex-wrap">
        {v.changes.length
          ? v.changes.map((field) => (
              <span key={field} className="rounded-md border border-primary/40 px-2 py-1">
                {field}
              </span>
            ))
          : "No differences."}
      </div>
      <p>
        Group {v.beforeGroupId ? `#${v.beforeGroupId} → ` : ""}#{v.afterGroupId} · Ignore rules:{" "}
        {v.beforeRules} → {v.afterRules}
      </p>
      {v.sections.length > 0 && (
        <div>
          <p className="text-muted-foreground mb-1">Changed sections · lines before → after</p>
          <ul className="divide-y">
            {v.sections.map((s) => (
              <li key={s.label} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span className="font-mono break-words">{s.label}</span>
                <span className="tabular-nums">
                  {s.before} → {s.after}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Values and patterns are hidden. Equal counts can still mean different settings. Unrecognized sections
        are grouped under Other settings.
      </p>
    </section>
  );
}

export type EditorSelection = { baseline?: GoldenConfig; retire?: boolean };
type Props = EditorSelection & { close: () => void; saved: (id: number, retired: boolean) => void };
export function BaselineEditor({ baseline, retire = false, close, saved }: Props) {
  const groups = useListGroups();
  // Keep an immutable starting revision and an in-memory draft for this
  // dialog only. A background list refresh must never rebase a pending edit.
  const [name, setName] = useState(baseline?.name ?? "");
  const [groupId, setGroup] = useState(String(baseline?.groupId ?? ""));
  const [reason, setReason] = useState("");
  const [content, setContent] = useState("");
  const [patterns, setPatterns] = useState("");
  const [replace, setReplace] = useState(!baseline);
  const [replaceRules, setReplaceRules] = useState(!baseline);
  const [preview, setPreview] = useState<BaselineComparison>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const scroll = useRef<HTMLDivElement>(null);
  const group = groups.data?.find((g) => g.id === Number(groupId));
  const valid =
    reason.trim().length >= 3 && (retire || (!!group && !!name.trim() && (!replace || !!content.trim())));
  async function submit() {
    if (pending.current || !valid) return;
    pending.current = true;
    setBusy(true);
    setError("");
    const proposal = {
      name: name.trim(),
      groupId: Number(groupId),
      reason: reason.trim(),
      ...(replace ? { content } : {}),
      ...(replaceRules
        ? {
            ignorePatterns: patterns
              .split("\n")
              .map((r) => r.trim())
              .filter(Boolean),
          }
        : {}),
    };
    try {
      if (retire && baseline) {
        await deleteGoldenConfig(baseline.id, { expectedRevision: baseline.revision, reason: reason.trim() });
        saved(baseline.id, true);
      } else if (!preview) {
        const next = await previewBaseline({
          ...proposal,
          ...(baseline ? { baselineId: baseline.id, expectedRevision: baseline.revision } : {}),
        });
        setPreview(next);
        if (scroll.current) scroll.current.scrollTop = 0;
      } else {
        const result = baseline
          ? await updateGoldenConfig(baseline.id, { ...proposal, expectedRevision: baseline.revision })
          : await createGoldenConfig({ ...proposal, content });
        saved(result.id, false);
      }
    } catch (e) {
      const status = (e as { status?: number }).status;
      setPreview(undefined);
      setError(
        status === 409 || status === 404
          ? "The baseline changed, was retired, or the group is unavailable or already in use. Close, refresh and reopen before trying again."
          : status === 400
            ? "Check the reason, export and patterns. Make at least one change. Do not include credentials in your reason."
            : status === 413
              ? "This proposal exceeds 1 MiB. Reduce the export size."
              : "Could not verify this change. Refresh and check revision history before retrying.",
      );
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !pending.current) close();
      }}
    >
      <DialogContent className="max-w-2xl w-[calc(100%-1.5rem)] max-h-[90dvh] flex flex-col overflow-hidden p-4 sm:p-6">
        <DialogHeader className="pr-6 text-left">
          <DialogTitle>
            {retire
              ? "Retire baseline"
              : preview
                ? "Review changes"
                : baseline
                  ? "Edit Golden Config"
                  : "New Golden Config"}
          </DialogTitle>
          <DialogDescription className="break-words">
            {baseline
              ? `${baseline.name} · Revision ${baseline.revision} · ${baseline.groupName}`
              : "Create a baseline for a device group. No settings are sent to devices."}
          </DialogDescription>
        </DialogHeader>
        <div ref={scroll} className="overflow-y-auto min-h-0 space-y-4 px-1 py-1 text-sm">
          {preview ? (
            <div role="status" className="space-y-3 break-words">
              <p>
                <strong>{name}</strong> · {group?.name ?? `Group #${groupId}`}
              </p>
              <p>Reason: {reason}</p>
              <ChangeSummary value={preview} />
              <p>
                {baseline
                  ? "Saving archives the last results. Recheck drift and linked policies against the new revision. "
                  : ""}
                No device configuration will be changed.
              </p>
            </div>
          ) : (
            <fieldset disabled={busy} className="min-w-0 space-y-4">
              {retire ? (
                <p>
                  Stop future checks and release this group. Linked policies will have no active baseline.
                  Saved revisions and recorded results will remain in history.
                </p>
              ) : (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-2">
                      <Label htmlFor="baseline-group">Target group</Label>
                      <select
                        className={`${selectStyle} w-full`}
                        id="baseline-group"
                        value={groupId}
                        onChange={(e) => setGroup(e.target.value)}
                      >
                        <option value="">Select group</option>
                        {groups.data?.map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.name} · #{g.id}
                          </option>
                        ))}
                      </select>
                      {groups.isError && <p role="alert">Groups unavailable. Close and retry.</p>}
                    </div>
                    <div className="space-y-2">
                      <Label htmlFor="baseline-name">Name</Label>
                      <Input
                        id="baseline-name"
                        value={name}
                        maxLength={160}
                        onChange={(e) => setName(e.target.value)}
                      />
                    </div>
                  </div>
                  {baseline && (
                    <p className="text-muted-foreground">
                      Stored values stay hidden. Leave both boxes unchecked to keep the existing export and
                      ignore rules.
                    </p>
                  )}
                  {baseline && (
                    <label className="flex gap-2 items-center min-h-10">
                      <input
                        type="checkbox"
                        checked={replace}
                        onChange={(e) => setReplace(e.target.checked)}
                      />
                      Replace configuration
                    </label>
                  )}
                  {replace && (
                    <div className="space-y-2">
                      <Label htmlFor="baseline-content">Configuration export</Label>
                      <Textarea
                        id="baseline-content"
                        spellCheck={false}
                        autoComplete="off"
                        className="font-mono text-xs min-h-32"
                        value={content}
                        onChange={(e) => setContent(e.target.value)}
                        placeholder="Paste the complete desired export without credentials"
                      />
                    </div>
                  )}
                  {baseline && (
                    <label className="flex gap-2 items-center min-h-10">
                      <input
                        type="checkbox"
                        checked={replaceRules}
                        onChange={(e) => setReplaceRules(e.target.checked)}
                      />
                      Replace ignore rules ({baseline.ruleCount} saved)
                    </label>
                  )}
                  {replaceRules && (
                    <div className="space-y-2">
                      <Label htmlFor="baseline-rules">Ignore patterns (one regex per line)</Label>
                      <Textarea
                        id="baseline-rules"
                        spellCheck={false}
                        autoComplete="off"
                        className="font-mono text-xs"
                        value={patterns}
                        onChange={(e) => setPatterns(e.target.value)}
                      />
                      <p className="text-muted-foreground text-xs">
                        Matching lines are ignored on both sides. An empty list removes all rules.
                      </p>
                    </div>
                  )}
                </>
              )}
              <div className="space-y-2">
                <Label htmlFor="baseline-reason">Reason for {retire ? "retirement" : "change"}</Label>
                <Input
                  id="baseline-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  autoComplete="off"
                  maxLength={160}
                  aria-describedby="baseline-note"
                />
                <p id="baseline-note" className="text-xs text-muted-foreground">
                  3–160 characters, visible to administrators. No sensitive values.
                </p>
              </div>
            </fieldset>
          )}
        </div>
        {error && (
          <p role="alert" className="text-sm">
            {error}
          </p>
        )}
        <DialogFooter className="mt-0 gap-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => (preview ? setPreview(undefined) : close())}
          >
            {preview ? "Back to edit" : "Cancel"}
          </Button>
          <Button variant={retire ? "destructive" : "default"} disabled={!valid || busy} onClick={submit}>
            {busy
              ? "Please wait…"
              : retire
                ? "Retire baseline"
                : preview
                  ? `Save revision ${preview.to}`
                  : "Preview changes"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
