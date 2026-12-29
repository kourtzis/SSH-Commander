import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getListFleetInboxQueryKey,
  useListFleetInbox,
  saveInboxReceipt,
  setInboxSnooze,
  type FleetRecord,
  type InboxSnoozeRequestMinutes,
  type ListFleetInboxParams,
} from "@workspace/api-client-react";
import { useAuth } from "@/contexts/auth-context";
import { formatDate } from "@/lib/utils";

// The only cross-tab message is an invalidation signal. Never share a row,
// a viewer ID or a count; each tab must fetch its own authorized snapshot.
const channelName = "ssh-commander-inbox";
function channel() {
  try {
    return new BroadcastChannel(channelName);
  } catch {
    return null;
  } // Focus, visibility and polling work in private windows too.
}

export function useInbox(params: ListFleetInboxParams = {}, enabled = true) {
  const { user } = useAuth();
  const active = enabled && !!user && !user.scoped;
  const result = useListFleetInbox(params, {
    query: {
      enabled: active,
      queryKey: [...getListFleetInboxQueryKey(params), user?.id, user?.role, user?.accessRevision],
      retry: false,
      refetchInterval: 30000,
      refetchOnWindowFocus: "always",
      refetchOnMount: "always",
    },
  });
  const { refetch, dataUpdatedAt } = result;
  const mismatch = result.data?.viewerId !== undefined && result.data.viewerId !== user?.id;
  const data = active && !mismatch && !result.isError ? result.data : undefined;
  useEffect(() => {
    if (!active) return;
    const updates = channel();
    function refresh() {
      if (!document.hidden) void refetch({ cancelRefetch: false });
    }
    if (updates)
      updates.onmessage = (event) => {
        // A read started before a write in another tab could still be in flight.
        if (event.data === "changed" && !document.hidden) void refetch();
      };
    window.addEventListener("pageshow", refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      updates?.close();
      window.removeEventListener("pageshow", refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [active, refetch]);
  useEffect(() => {
    if (!data?.serverTime || !data.nextReturnAt) return;
    // Measure the interval on the server, then subtract the cached response's
    // age. A fast or slow workstation must not decide what is still snoozed.
    const delay = Date.parse(data.nextReturnAt) - Date.parse(data.serverTime);
    if (!Number.isFinite(delay) || delay < 0) return;
    const timer = window.setTimeout(
      () => {
        if (!document.hidden) void refetch({ cancelRefetch: false });
      },
      Math.max(100, delay + 50 - Math.max(0, Date.now() - dataUpdatedAt)),
    );
    return () => window.clearTimeout(timer);
  }, [data?.serverTime, data?.nextReturnAt, dataUpdatedAt, refetch]);
  return { data, refetch, isError: result.isError || mismatch || !active };
}

type Action = "read" | "unread" | "acknowledge" | "reopen" | InboxSnoozeRequestMinutes;
type Update = { row: FleetRecord; action: Action };
export function useInboxActions() {
  const { user } = useAuth();
  const client = useQueryClient();
  const [failed, setFailed] = useState<Update>();
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 10000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  async function act(row: FleetRecord, action: Action) {
    if (!user || user.scoped || lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(undefined);
    setNotice("");
    const identity = { viewerId: user.id, key: row.key };
    try {
      if (typeof action === "number") {
        if (!row.occurrence) throw Error("Event unavailable");
        const result = await setInboxSnooze({ ...identity, occurrence: row.occurrence, minutes: action });
        if (action && !Number.isFinite(Date.parse(result.snoozedUntil ?? "")))
          throw Error("Missing return time");
        setNotice(
          action
            ? `Snoozed until ${formatDate(result.snoozedUntil)} (local time).`
            : "Returned to your inbox.",
        );
      } else {
        await saveInboxReceipt({ ...identity, action, occurrence: row.occurrence ?? undefined });
      }
      const updates = channel();
      updates?.postMessage("changed");
      updates?.close();
      await client.invalidateQueries({ queryKey: getListFleetInboxQueryKey() });
    } catch (error) {
      // No optimistic removal. Keep the exact event and duration available for retry.
      setFailed({ row, action });
      if ([401, 403, 404].includes((error as { status?: number })?.status ?? 0)) {
        // Recheck the list immediately if the item or the viewer's access changed.
        await client.invalidateQueries({ queryKey: getListFleetInboxQueryKey() });
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return {
    act,
    busy,
    notice,
    failed,
    clearFeedback: () => {
      setNotice("");
      setFailed(undefined);
    },
  };
}
