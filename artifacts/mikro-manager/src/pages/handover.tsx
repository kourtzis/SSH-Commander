import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ArrowLeft, ArrowUpRight, Download, Printer, TriangleAlert } from "lucide-react";
import { getMe, getShiftHandover } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { downloadText, formatHandover, printText, warning } from "@/lib/handover";

const localZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zones = [...new Set(["UTC", localZone, ...Intl.supportedValuesOf("timeZone")])];
const surface = "min-w-0 rounded-xl border bg-card p-4 space-y-3";
const muted = "text-sm text-muted-foreground";
const link =
  "inline-flex min-h-10 items-center gap-2 rounded font-medium underline underline-offset-4 hover:text-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring";
const caution = "flex gap-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm";
type Snapshot = ReturnType<typeof formatHandover>;
function initial() {
  const now = Date.now();
  const clock = new Intl.DateTimeFormat("sv-SE", {
    timeZone: localZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const stamp = (ms: number) => clock.format(ms).replace(" ", "T");
  return { from: stamp(now - 8 * 3600000), to: stamp(now), zone: localZone };
}

export function Handover({ viewer }: { viewer: number }) {
  const [form, setForm] = useState(initial);
  const [report, setReport] = useState<Snapshot>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  function edit(key: keyof typeof form, value: string) {
    setForm({ ...form, [key]: value });
    setReport(undefined);
    setMessage("");
  }
  async function run(action: "preview" | "print" | "download") {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const options = { signal: controller.signal, cache: "no-store" as const };
    setBusy(true);
    setMessage("");
    try {
      if (action === "preview") {
        setReport(undefined);
        const snapshot = await getShiftHandover(form, options);
        if (!controller.signal.aborted) setReport(formatHandover(snapshot));
      } else if (report) {
        // Recheck the session without changing the snapshot the lead saw.
        const session = await getMe(options);
        if (controller.signal.aborted) return;
        if (session.id !== viewer || session.role !== "admin") {
          setReport(undefined);
          setMessage("Administrator access changed. Sign in again.");
          return;
        }
        if (action === "print") printText(report.text);
        else downloadText(report.text);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      const status = (error as { status?: number })?.status;
      setReport(undefined);
      setMessage(
        status === 400
          ? "Check the shift dates and time zone. For a skipped or repeated minute, enter the shift in UTC."
          : status === 401 || status === 403
            ? "Administrator access required. Sign in again."
            : status === 429
              ? "Too many requests. Wait a minute and try again."
              : "Could not prepare the handover. Check your session and preview again.",
      );
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-10 [overflow-wrap:anywhere]">
      <header>
        <Link className={`${link} text-sm`} href="/admin/operations">
          <ArrowLeft className="size-4" aria-hidden />
          Operations
        </Link>
        <h1 className="text-2xl font-bold tracking-tight">Shift handover</h1>
        <p className={muted}>Review current work and shift events without changing or sending anything.</p>
      </header>
      <form
        className={surface}
        onSubmit={(e) => {
          e.preventDefault();
          void run("preview");
        }}
      >
        <fieldset
          disabled={busy}
          aria-describedby="shift-help"
          className="grid min-w-0 items-end gap-3 text-sm sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_auto]"
        >
          {(["from", "to"] as const).map((key) => (
            <label key={key} className="min-w-0 font-medium">
              {key === "from" ? "Shift start" : "Shift end"}
              <Input
                className="mt-1 h-11 min-w-0 max-w-full px-2 [color-scheme:dark] [.light_&]:[color-scheme:light]"
                type="datetime-local"
                required
                value={form[key]}
                onChange={(e) => edit(key, e.target.value)}
              />
            </label>
          ))}
          <label className="min-w-0 font-medium">
            Time zone
            <select
              value={form.zone}
              onChange={(e) => edit("zone", e.target.value)}
              className="mt-1 block h-11 w-full min-w-0 rounded-lg border bg-background px-3 focus-visible:ring-2 focus-visible:ring-ring"
            >
              {zones.map((zone) => (
                <option key={zone}>{zone}</option>
              ))}
            </select>
          </label>
          <Button type="submit" className="h-11">
            Preview handover
          </Button>
        </fieldset>
        <p className={muted} id="shift-help">
          Up to 48 elapsed hours, ending no later than now. Enter local times in the selected zone. The end
          minute is excluded.
        </p>
        {message && (
          <p role="alert" className={caution}>
            {message}
          </p>
        )}
      </form>
      <div role="status" className={busy ? muted : "sr-only"}>
        {busy ? "Preparing handover…" : report ? `Preview ready. ${report.incomplete ? warning : ""}` : ""}
      </div>
      {report && (
        <>
          <header className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">Redacted summary</h2>
              <p className="text-sm">{report.created}</p>
              <p className={muted}>{report.range}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy} variant="outline" onClick={() => run("print")}>
                <Printer className="size-4" aria-hidden />
                Print
              </Button>
              <Button disabled={busy} variant="outline" onClick={() => run("download")}>
                <Download className="size-4" aria-hidden />
                Download text
              </Button>
            </div>
          </header>
          {report.incomplete && (
            <p className={caution}>
              <TriangleAlert className="size-5 shrink-0" aria-hidden />
              {warning}
            </p>
          )}
          <div className="grid min-w-0 items-start gap-4 lg:grid-cols-2">
            {report.blocks.map((block) => (
              <section key={block.kind} className={surface} aria-labelledby={`heading-${block.kind}`}>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    {block.timing}
                  </p>
                  <h3
                    id={`heading-${block.kind}`}
                    className="flex items-baseline justify-between gap-2 text-lg font-semibold"
                  >
                    {block.title}
                    <span className="tabular-nums">{block.total ?? "—"}</span>
                  </h3>
                  <p className={muted}>{block.description}</p>
                </div>
                {block.issue && <p className={caution}>{block.issue}</p>}
                {block.total === 0 && <p className="text-sm">No matching records.</p>}
                {!!block.rows.length && (
                  <ul className="divide-y border-t text-sm">
                    {block.rows.map((row, i) => (
                      <li key={i} className="flex flex-wrap items-center justify-between gap-x-2 py-1">
                        <a className={link} href={`${import.meta.env.BASE_URL}${row.href.slice(1)}`} target="_blank" rel="noopener noreferrer">
                          {row.label}
                          <ArrowUpRight className="size-4 shrink-0" aria-hidden />
                          <span className="sr-only"> (opens in new tab)</span>
                        </a>
                        <span className="text-muted-foreground tabular-nums">{row.detail}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
          <p className={muted}>
            Based on retained records only. Deleted schedules and their history are not included. Print and
            download contain text only, without links or personal notes.
          </p>
        </>
      )}
    </div>
  );
}
