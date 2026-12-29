import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { getGetGovernanceQueryKey, type ChangeReview } from "@workspace/api-client-react";

export function pastDeadline(review: ChangeReview, at = Date.now()) {
  return !(Date.parse(review.expiresAt) > at);
}

// One timer covers every visible approval. The local deadline is a safety
// interlock only: only a fresh inbox response can mark the request expired.
export function useApprovalDeadlines(reviews: ChangeReview[]) {
  const client = useQueryClient();
  const [asOf, setAsOf] = useState(Date.now);
  const notified = useRef(new Set<string>());
  useEffect(() => {
    let timer: number | undefined;
    function check() {
      window.clearTimeout(timer);
      const now = Date.now();
      const due = new Set<string>();
      let next = Infinity;
      for (const r of reviews) {
        if (r.state !== "pending" && r.state !== "approved") continue;
        if (pastDeadline(r, now)) due.add(`${r.id}:${r.expiresAt}`);
        else next = Math.min(next, Date.parse(r.expiresAt));
      }
      setAsOf(now);
      // A clock ahead of the server must not create an invalidation loop.
      const refresh = [...due].some((key) => !notified.current.has(key));
      notified.current = due;
      if (refresh) void client.invalidateQueries({ queryKey: getGetGovernanceQueryKey(), exact: true });
      if (Number.isFinite(next)) timer = window.setTimeout(check, Math.min(next - now, 2_147_483_647));
    }
    check();
    // Background tabs can suspend timers well past their scheduled deadline.
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [client, reviews]);
  return asOf;
}
