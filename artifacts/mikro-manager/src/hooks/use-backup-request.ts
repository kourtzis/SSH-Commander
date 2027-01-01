import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod/v4";
import { runBackups, type BackupRunInput } from "@workspace/api-client-react";
import { formatDate } from "@/lib/utils";

export type BackupRun = {
  names: string[];
  at: string;
  status: "sending" | "started" | "refused" | "unknown";
  reason?: string; // why it was refused
  targeted?: number; // how many devices the server said it started
};
const accepted = z.object({ targeted: z.number() });

// Coverage and History say the same about a request that was not confirmed.
export const refusedTitle = "No backup was started";
export const unknownTitle = "We can’t tell if these backups started";
export const unconfirmed = (run: BackupRun) =>
  `The request was sent ${formatDate(run.at)}, but no confirmation came back. This page never sends it again by itself.`;

// What to do next on the page that asked, after a refusal.
type Advice = { missing: string; other: string };

// Only a 4xx reply proves that nothing started. A dropped connection, a
// gateway error or an unreadable reply can all follow an accepted request.
function refusal(error: unknown, advice: Advice) {
  const { status } = (error ?? {}) as { status?: number };
  if (!status || status < 400 || status >= 500 || status === 408) return undefined;
  if (status === 409) return `At least one of these devices is no longer in inventory. ${advice.missing}`;
  if (status === 401 || status === 403)
    return "Your access has changed. Reload the page, or ask an administrator if you still need it.";
  return `The server did not accept the request. ${advice.other}`;
}

export function useBackupRequest(page: "coverage" | "history", viewerId: number) {
  const client = useQueryClient();
  // In memory and per account, so the outcome outlasts a filter change or a
  // visit to another page. Sign-out clears the query cache.
  const queryKey = [`${page}-backup`, viewerId];
  const read = () => client.getQueryData<BackupRun | null>(queryKey);
  const save = (run: BackupRun | null) => client.setQueryData<BackupRun | null>(queryKey, run);
  const { data: run } = useQuery<BackupRun | null>({
    queryKey,
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  return {
    run,
    sending: run?.status === "sending",
    dismiss: () => save(null),
    // Sends one request and never repeats it. Returns nothing if another one is
    // still out, or if the account signed out before the answer came.
    async send(
      names: string[],
      data: BackupRunInput,
      confirms: (targeted: number) => boolean,
      advice: Advice,
    ): Promise<BackupRun | undefined> {
      // Read the cache, not "run": a second click can come before the next render.
      if (read()?.status === "sending") return undefined;
      const sent = { names, at: new Date().toISOString() };
      save({ ...sent, status: "sending" });
      let result: BackupRun;
      try {
        const { targeted } = accepted.parse(await runBackups(data, { signal: AbortSignal.timeout(30_000) }));
        if (!confirms(targeted)) throw Error("Unconfirmed result");
        result = { ...sent, status: "started", targeted };
      } catch (error) {
        const reason = refusal(error, advice);
        result = reason ? { ...sent, status: "refused", reason } : { ...sent, status: "unknown" };
      }
      // An answer that arrives after sign-out has nobody left to tell.
      if (!read()) return undefined;
      save(result);
      return result;
    },
  };
}
