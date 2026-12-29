import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { FileSpreadsheet, Upload } from "lucide-react";
import { importRouters, previewRouterImport, type ImportRoutersResponse } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { checkRequest, FileProblem, publicRows, readDeviceFile, type Sheet } from "@/lib/device-import-file";
import { ImportRows } from "./import-rows";

type Review = { sheet: Sheet; report: ImportRoutersResponse; finished: boolean };

function verify(report: ImportRoutersResponse, rows: Sheet["rows"], commit: boolean) {
  if (
    report.total !== rows.length ||
    report.results.length !== rows.length ||
    report.results.some(
      (r, i) =>
        r.index !== i ||
        r.sourceRow !== rows[i].sourceRow ||
        (commit ? r.status === "new" : r.status === "created"),
    )
  )
    throw Error("Unconfirmed import report");
}

export function DeviceImportDialog({ onClose }: { onClose: () => void }) {
  const query = useQueryClient();
  const [review, setReview] = useState<Review>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"reading" | "saving">();
  const [selected, setSelected] = useState(new Set<number>());
  const fileInput = useRef<HTMLInputElement>(null);
  const active = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (review) heading.current?.focus();
  }, [review]);

  async function compare(file: File) {
    if (active.current) return;
    const action = new AbortController();
    active.current = action;
    setError("");
    setBusy("reading");
    try {
      const sheet = await readDeviceFile(file);
      if (action.signal.aborted) return;
      const routers = publicRows(sheet.rows);
      checkRequest(routers);
      const report = await previewRouterImport({ routers }, { signal: action.signal });
      verify(report, routers, false);
      setSelected(new Set(report.results.filter((r) => r.status === "new").map((r) => r.sourceRow)));
      setReview({ sheet, report, finished: false });
    } catch (e) {
      setError(
        e instanceof FileProblem
          ? e.message
          : "Could not compare the file. Check your access and try again in a minute.",
      );
    } finally {
      active.current = null;
      setBusy(undefined);
    }
  }

  async function confirm() {
    if (active.current || !review || review.finished) return;
    const routers = review.sheet.rows.filter(
      (row, i) => selected.has(row.sourceRow) && review.report.results[i].status === "new",
    );
    if (!routers.length) return;
    try {
      checkRequest(routers);
    } catch (e) {
      setError(e instanceof FileProblem ? e.message : "Select fewer rows.");
      return;
    }
    const action = new AbortController();
    active.current = action;
    setBusy("saving");
    setError("");
    try {
      // Keep passwords out of mutation caches, history, reports and previews.
      const report = await importRouters({ routers }, { signal: action.signal });
      verify(report, routers, true);
      setReview({ sheet: { rows: publicRows(routers), mapping: [] }, report, finished: true });
    } catch {
      setReview(undefined);
      setError("Import not confirmed. Check Devices and compare the file again before retrying.");
    } finally {
      setSelected(new Set());
      setBusy(undefined);
      active.current = null;
      void query.invalidateQueries({ queryKey: ["/api/routers"] });
    }
  }
  const saving = busy === "saving";
  const finished = review?.finished;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
    >
      <DialogContent
        aria-busy={!!busy}
        className={`w-[calc(100%-1.5rem)] grid-cols-1 rounded-xl p-4 sm:p-6 ${review ? "max-w-3xl" : "max-w-lg"} ${saving ? "[&>button]:hidden" : ""}`}
      >
        <DialogHeader className="pr-5 text-left">
          <DialogTitle ref={heading} tabIndex={-1} className="flex items-center gap-2 outline-none">
            <FileSpreadsheet className="h-5 w-5 shrink-0 text-primary" />
            {!review ? "Import devices" : finished ? "Import results" : "Review devices"}
          </DialogTitle>
          <DialogDescription>
            {!review
              ? "Compare a spreadsheet with inventory before saving. Only new devices can be added."
              : finished
                ? `${review.report.created} created · ${review.report.skipped} skipped · ${review.report.failed} invalid or failed. Existing devices were not changed.`
                : "Matches use address and SSH port. Names must be unique. Only new rows can be selected."}
          </DialogDescription>
        </DialogHeader>
        {!review ? (
          <>
            <div className="rounded-xl border border-dashed border-primary/40 bg-primary/5 p-5 text-center">
              <input
                ref={fileInput}
                type="file"
                className="hidden"
                aria-label="Device spreadsheet"
                accept=".csv,.xlsx"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) void compare(file);
                }}
              />
              <Button disabled={!!busy} onClick={() => fileInput.current?.click()}>
                <Upload className="h-4 w-4" /> {busy ? "Comparing…" : "Choose spreadsheet"}
              </Button>
              <p className="mt-3 text-sm text-muted-foreground">
                UTF-8 CSV or XLSX (first sheet) · 2 MiB max
              </p>
              <p className="text-xs text-muted-foreground">Up to 10,000 data rows and 64 columns</p>
            </div>
            <div className="space-y-2 text-sm">
              <p>
                Put <code>name</code> and <code>ipAddress</code> in row 1 as column headers.
              </p>
              <p className="text-muted-foreground">
                Optional: sshPort (22), sshUsername (admin), sshPassword and description. Use plain values,
                not formulas.
              </p>
              <details className="text-muted-foreground">
                <summary className="cursor-pointer py-1 text-foreground">Other accepted headers</summary>
                <p>
                  Device name, router name or hostname → name. IP, IP address, address or host → ipAddress.
                  Port, user, username, pass, password, desc, note, notes and comment also work. Spaces and
                  underscores are ignored.
                </p>
              </details>
              <p className="text-xs text-muted-foreground">
                Passwords stay in this tab until you import selected rows. The original file is not uploaded.
              </p>
            </div>
          </>
        ) : (
          <ImportRows
            key={finished ? "results" : "preview"}
            {...review}
            selected={selected}
            setSelected={setSelected}
            disabled={saving}
          />
        )}
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/50 p-3 text-sm">
            {error}
          </p>
        )}
        {review && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => {
                setReview(undefined);
                setSelected(new Set());
                setError("");
              }}
            >
              {finished ? "Another file" : "Back"}
            </Button>
            {!finished && (
              <span className="text-sm text-muted-foreground" role="status">
                {selected.size} of {review.report.total} selected
              </span>
            )}
            {finished ? (
              <Button onClick={onClose}>Done</Button>
            ) : (
              <Button className="max-sm:w-full" disabled={!selected.size || saving} onClick={confirm}>
                {saving
                  ? "Rechecking and importing…"
                  : `Import ${selected.size} device${selected.size === 1 ? "" : "s"}`}
              </Button>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
