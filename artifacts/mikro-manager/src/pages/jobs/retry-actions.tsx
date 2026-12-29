import { useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { RefreshCw, WifiOff, TriangleAlert } from "lucide-react";
import {
  getGetJobQueryKey,
  getGetRetryPreviewQueryKey,
  getListJobsQueryKey,
  useGetRetryPreview,
  useRetryJobSubset,
  type RetryConfirmationMode,
  type BatchJobWithTasks,
  type RetryPreview,
} from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type Review = { mode: RetryConfirmationMode; plan: RetryPreview };

export function RetryActions({ job }: { job: BatchJobWithTasks }) {
  const finished = job.status === "completed" || job.status === "failed";
  const failures = finished && job.tasks.some((task) => task.status === "failed");
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const submitting = useRef(false);
  const [, navigate] = useLocation();
  const client = useQueryClient();
  const retry = useRetryJobSubset();
  const preview = useGetRetryPreview(job.id, {
    query: { queryKey: getGetRetryPreviewQueryKey(job.id), enabled: failures, staleTime: 0, retry: false },
  });
  const eligible = preview.data?.devices.filter((device) => !device.exclusion) ?? [];
  const offline = eligible.filter((device) => device.unreachable);
  const linked = job.retryOfId || job.retryJobIds?.length;
  if (!failures && !linked) return null;

  // Freeze the displayed list until the operator explicitly reviews a new one.
  // A refetch on window focus must never silently change the confirm button.
  function open(mode: RetryConfirmationMode) {
    if (preview.data) {
      setError("");
      setReview({ mode, plan: preview.data });
    }
  }
  async function submit() {
    if (!review || submitting.current || error) return;
    submitting.current = true;
    try {
      const run = await retry.mutateAsync({
        id: job.id,
        data: { mode: review.mode, revision: review.plan.revision },
      });
      void client.invalidateQueries({ queryKey: getListJobsQueryKey() });
      void client.invalidateQueries({ queryKey: getGetJobQueryKey(job.id) });
      void client.invalidateQueries({ queryKey: getGetRetryPreviewQueryKey(job.id) });
      navigate(`/jobs/${run.jobId}`);
    } catch (err) {
      const status = (err as { status?: number }).status;
      setError(
        status === 409
          ? "The selection changed or was already retried. Close and review the updated list."
          : "Could not confirm the retry. Check job history before trying again.",
      );
      void preview.refetch();
      void client.invalidateQueries({ queryKey: getGetJobQueryKey(job.id) });
    } finally {
      submitting.current = false;
    }
  }
  const rows =
    review?.plan.devices.map((device) => ({
      ...device,
      reason:
        device.exclusion ??
        (review.mode === "unreachable" && !device.unreachable ? "Not confirmed unreachable" : null),
    })) ?? [];
  const count = rows.filter((row) => !row.reason).length;
  return (
    <section
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card/40 p-4 text-sm"
      aria-label="Job retries"
    >
      <div className="flex flex-wrap items-center gap-3">
        {failures && <h2 className="font-semibold">Retry unsuccessful devices</h2>}
        {job.retryOfId && (
          <Link className="text-primary underline" href={`/jobs/${job.retryOfId}`}>
            Original job #{job.retryOfId}
          </Link>
        )}
        {job.retryJobIds?.map((id) => (
          <Link key={id} href={`/jobs/${id}`} className="text-primary underline">
            Retry #{id}
          </Link>
        ))}
      </div>
      {failures && (
        <div className="flex flex-wrap items-center gap-2">
          {preview.isLoading ? (
            <span role="status">Checking eligibility…</span>
          ) : preview.isError ? (
            <>
              <span role="alert">
                {job.totalTasks > 5000
                  ? "Selective retry is limited to 5,000 devices."
                  : "Retry preview unavailable."}
              </span>
              <Button variant="outline" onClick={() => preview.refetch()}>
                Check again
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={() => open("failed")}>
                <RefreshCw />
                {eligible.length ? `Retry failed (${eligible.length})` : "Review exclusions"}
              </Button>
              {offline.length > 0 && (
                <Button variant="outline" onClick={() => open("unreachable")}>
                  <WifiOff />
                  Retry unreachable ({offline.length})
                </Button>
              )}
            </>
          )}
        </div>
      )}
      <Dialog
        open={!!review}
        onOpenChange={(open) => {
          if (!open && !submitting.current) setReview(null);
        }}
      >
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>Review {review?.mode === "failed" ? "failed" : "unreachable"} devices</DialogTitle>
            <DialogDescription>
              {count} included · {rows.length - count} excluded. A new job will reuse the original per-device
              commands and settings, not current group membership.
            </DialogDescription>
          </DialogHeader>
          {count > 0 && (
            <div className="flex gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>
                Commands may have partially executed. Review the original output before repeating changes. A
                failure without a confirmed connection error is never classified as unreachable.
              </p>
            </div>
          )}
          <ul
            aria-label="Retry eligibility"
            tabIndex={0}
            className="max-h-[38dvh] divide-y overflow-y-auto rounded-lg border px-3 text-sm"
          >
            {rows.map((row) => (
              <li
                key={row.taskId}
                className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-3"
              >
                <div className="min-w-0 break-words">
                  <span className="font-medium">{row.name}</span>
                  <p className="font-mono text-xs text-muted-foreground">{row.address}</p>
                </div>
                <span className={row.reason ? "text-muted-foreground" : "font-medium text-primary"}>
                  {row.reason
                    ? `Excluded: ${row.reason}`
                    : row.unreachable
                      ? "Included · Unreachable"
                      : "Included · Failed"}
                </span>
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => setReview(null)} disabled={retry.isPending}>
              Close
            </Button>
            <Button onClick={submit} disabled={!count || retry.isPending || !!error}>
              {retry.isPending ? "Starting…" : `Confirm retry (${count})`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
