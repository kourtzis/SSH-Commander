import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { ArrowUpRight, Check, CircleHelp, ListChecks, RefreshCw } from "lucide-react";
import { z } from "zod/v4";
import { getGetFirstSetupQueryKey, setSetupVisibility, useGetFirstSetup } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { isReturning, markReturn } from "./setup-return";

const steps = [
  {
    key: "protectedAccount",
    title: "Protect your account",
    reason: "Enable two-factor authentication to protect administrator sign-ins.",
    page: "Account & Security",
    href: "/security",
  },
  {
    key: "device",
    title: "Add your first device",
    reason: "Save a device in your inventory so you can manage it from here.",
    page: "Devices",
    href: "/routers",
  },
  {
    key: "grouped",
    title: "Organize a device group",
    reason: "Add a device to a group or match it with a Smart Group to simplify maintenance.",
    page: "Groups",
    href: "/groups",
  },
  {
    key: "backup",
    title: "Confirm a successful backup",
    reason: "Check that a current device has a saved configuration you can refer to after changes.",
    page: "Backups",
    href: "/backups",
  },
] as const;

const evidence = z
  .object({
    viewerId: z.number().int().positive(),
    visible: z.boolean(),
    protectedAccount: z.boolean(),
    device: z.boolean(),
    grouped: z.boolean().nullable(),
    backup: z.boolean(),
  })
  .refine((data) => data.device || (!data.grouped && !data.backup));

// Only mounted on the administrator dashboard. Each return from a destination
// discards the last snapshot and reads current evidence, not link visits.
export function FirstSetupChecklist({ viewerId }: { viewerId: number }) {
  const report = useGetFirstSetup({
    query: {
      queryKey: [...getGetFirstSetupQueryKey(), viewerId],
      retry: false,
      gcTime: 0,
      staleTime: 0,
      refetchOnMount: "always",
      refetchOnWindowFocus: "always",
    },
  });
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const retry = useRef<HTMLButtonElement>(null);
  const returning = useRef(isReturning(viewerId));
  const parsed = report.isSuccess && !report.isPlaceholderData ? evidence.safeParse(report.data) : null;
  const data = parsed?.success ? parsed.data : null;
  const status = (report.error as { status?: number } | null)?.status;
  useEffect(() => {
    if (restoreFocus.current && !saving && !report.isFetching) {
      toggle.current?.focus();
      restoreFocus.current = false;
    }
  }, [saving, report.isFetching]);
  // Back from a setup page: once the new evidence is in, focus the checklist, or
  // whichever control stands in for it. Never open one the server says to hide.
  useEffect(() => {
    if (!returning.current || report.isFetching) return;
    returning.current = false;
    markReturn(undefined);
    // Leave focus alone if the user moved on while the evidence loaded.
    if (document.activeElement?.matches("body, main"))
      (heading.current ?? toggle.current ?? retry.current)?.focus();
  }, [report.isFetching]);
  if (status === 401 || status === 403 || (data && data.viewerId !== viewerId)) return null;
  if (report.isLoading)
    return (
      <span role="status" className="sr-only">
        Checking setup status…
      </span>
    );
  if (!data)
    return (
      <div className="flex flex-wrap items-center gap-2 text-sm" role="status">
        Setup status unavailable.
        <Button
          ref={retry}
          variant="outline"
          size="sm"
          disabled={report.isFetching}
          onClick={() => void report.refetch()}
        >
          Retry setup
        </Button>
      </div>
    );
  async function changeVisibility(visible: boolean) {
    if (saving || report.isFetching) return;
    restoreFocus.current = true;
    setSaving(true);
    setFailed(false);
    try {
      const result = await setSetupVisibility({ viewerId, visible });
      if (result.viewerId !== viewerId || result.visible !== visible) throw Error("Unexpected preference");
      await report.refetch();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  const message = failed && (
    <p role="alert" className="text-sm">
      Could not save your checklist preference. Try again.
    </p>
  );
  const complete = steps.filter((s) => data[s.key] === true).length;
  if (!data.visible)
    return (
      <>
        <Button
          ref={toggle}
          variant="outline"
          disabled={saving || report.isFetching}
          onClick={() => void changeVisibility(true)}
        >
          <ListChecks className="size-4" aria-hidden />
          Show setup checklist
        </Button>
        {message}
      </>
    );
  return (
    <Card className="glass-panel mt-2 min-w-0 basis-full">
      <section aria-labelledby="first-setup-title" aria-busy={saving || report.isFetching}>
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 sm:p-5">
          <div className="space-y-1.5">
            <h2 id="first-setup-title" ref={heading} tabIndex={-1} className="text-lg font-semibold">
              Setup checklist
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground" role="status">
              <progress
                value={complete}
                max={steps.length}
                className="h-2 w-28 accent-primary"
                aria-label="Setup progress"
              />
              <span>
                {complete} of {steps.length} complete{data.grouped === null ? " · 1 unknown" : ""}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={report.isFetching || saving}
              onClick={() => void report.refetch()}
            >
              <RefreshCw className="size-4" aria-hidden />
              Refresh status
            </Button>
            <Button
              ref={toggle}
              variant="ghost"
              disabled={report.isFetching || saving}
              onClick={() => void changeVisibility(false)}
            >
              Hide checklist
            </Button>
          </div>
          {message}
        </div>
        <ol className="grid sm:grid-cols-2">
          {steps.map(({ key, title, reason, page, href }, index) => {
            const done = data[key];
            return (
              <li key={key} className="min-w-0 border-t sm:even:border-l">
                <Link
                  href={href}
                  state={{ fromSetup: viewerId }}
                  onClick={(event) => {
                    // A modified click opens another tab and leaves this visit as it is.
                    if (!(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) markReturn(viewerId);
                  }}
                  className="flex h-full items-start gap-3 p-4 hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring sm:p-5"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "grid size-7 shrink-0 place-items-center rounded-full border text-sm font-semibold",
                      done && "border-primary/40 bg-primary/10 text-foreground",
                    )}
                  >
                    {done ? (
                      <Check className="size-4" />
                    ) : done === null ? (
                      <CircleHelp className="size-4" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span className="flex min-w-0 flex-col gap-1 text-sm">
                    <span className="font-semibold">{title}</span>
                    <span className="text-muted-foreground">{reason}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                      <span className="font-medium">
                        {done ? "Complete" : done === null ? "Status unknown" : "To do"}
                      </span>
                      <span className="inline-flex items-center gap-1 underline underline-offset-4">
                        {page}
                        <ArrowUpRight className="size-3.5" aria-hidden />
                      </span>
                    </span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>
    </Card>
  );
}
