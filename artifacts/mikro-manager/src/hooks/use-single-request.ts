import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDate } from "@/lib/utils";

export type SentRequest = {
  names: string[];
  at: string;
  status: "sending" | "started" | "refused" | "unknown";
  reason?: string; // why it was refused
};

export const unconfirmed = (run: SentRequest) =>
  `The request was sent ${formatDate(run.at)}, but no confirmation came back. This page never sends it again by itself.`;

// What to do next on the page that asked, after a refusal.
export type Advice = { missing: string; other: string };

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

// For work on devices that must not start twice. "Result" is what the page
// needs from the server's answer.
export function useSingleRequest<Result extends object>(name: string, viewerId: number) {
  type Run = SentRequest & Partial<Result>;
  const client = useQueryClient();
  // In memory and per account, so the outcome outlasts a filter change or a
  // visit to another page. Sign-out clears the query cache.
  const queryKey = [name, viewerId];
  const read = () => client.getQueryData<Run | null>(queryKey);
  const save = (run: Run | null) => client.setQueryData<Run | null>(queryKey, run);
  const { data: run } = useQuery<Run | null>({
    queryKey,
    queryFn: skipToken,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  return {
    run,
    sending: run?.status === "sending",
    dismiss: () => save(null),
    // Sends one request and never repeats it. "request" must throw unless the
    // answer confirms the start. Returns nothing if another one is still out, or
    // if the account signed out before the answer came.
    async send(
      names: string[],
      request: (signal: AbortSignal) => Promise<Result>,
      advice: Advice,
    ): Promise<Run | undefined> {
      // Read the cache, not "run": a second click can come before the next render.
      if (read()?.status === "sending") return undefined;
      const sent = { names, at: new Date().toISOString() };
      save({ ...sent, status: "sending" } as Run);
      let result: Run;
      try {
        result = { ...sent, status: "started", ...(await request(AbortSignal.timeout(30_000))) };
      } catch (error) {
        const reason = refusal(error, advice);
        result = (reason ? { ...sent, status: "refused", reason } : { ...sent, status: "unknown" }) as Run;
      }
      // An answer that arrives after sign-out has nobody left to tell.
      if (!read()) return undefined;
      save(result);
      return result;
    },
  };
}
