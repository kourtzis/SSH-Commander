import { useEffect, useRef, type RefObject } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/auth-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";

// A decision this account has sent, with the state it was sent in. It locks the
// request until the inbox catches up ("saved"), the server refuses ("refused")
// or, when no answer came back ("unknown"), until its status is checked.
export type Decision = {
  action: string;
  from: string;
  status: "sending" | "saved" | "unknown" | "refused";
  message?: string; // why it was refused
};

// Only a 4xx reply proves the server refused. A dropped connection, a gateway
// error or an unreadable reply can all follow a decision that was saved.
export function refusal(error: unknown) {
  const { status, data } = (error ?? {}) as { status?: number; data?: { error?: string } };
  if (!status || status < 400 || status >= 500 || status === 408) return undefined;
  return `Your decision was not saved. ${data?.error ?? "Refresh the inbox and try again."}`;
}

// In memory and per account, so closing the request, a failed inbox refresh or
// visiting another page can't unlock it. Sign-out clears the query cache.
export function useDecisions() {
  const client = useQueryClient();
  const { user } = useAuth();
  const queryKey = ["approval-decisions", user?.id];
  const read = () => client.getQueryData<Record<number, Decision>>(queryKey) ?? {};
  const { data } = useQuery({
    queryKey,
    queryFn: read,
    enabled: false,
    initialData: {},
    staleTime: Infinity,
    gcTime: Infinity,
  });
  return {
    all: data,
    // Reads the cache directly. A burst of clicks can arrive before a render.
    has: (id: number) => id in read(),
    start: (id: number, action: string, from: string) =>
      client.setQueryData(queryKey, { ...read(), [id]: { action, from, status: "sending" } }),
    // An answer that arrives after sign-out has nothing left to update.
    answer(id: number, status: Decision["status"], message?: string) {
      const entry = read()[id];
      if (entry) client.setQueryData(queryKey, { ...read(), [id]: { ...entry, status, message } });
    },
    remove(id: number) {
      const { [id]: _, ...rest } = read();
      client.setQueryData(queryKey, rest);
    },
  };
}

export const past: Record<string, string> = {
  approve: "approved",
  reject: "rejected",
  withdraw: "withdrawn",
  release: "released",
};

export type Note = { text: string; refused?: boolean };

export function Outcome({ id, entry, note, checking, failed, announce, onCheck }: {
  id: number;
  entry?: Decision;
  note?: Note;
  checking: boolean;
  failed: boolean;
  announce: RefObject<number>; // the request whose news should take focus
  onCheck: () => void;
}) {
  const message = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (announce.current !== id) return;
    announce.current = 0;
    message.current?.focus();
  });
  return (
    <Card
      id={`approval-outcome-${id}`}
      className={`p-4 space-y-3 break-words ${entry ? "border-amber-500/60 bg-amber-500/10" : "glass-panel"}`}
    >
      <div ref={message} tabIndex={-1} role={entry || note?.refused ? "alert" : "status"} className="space-y-1">
        {entry ? (
          <>
            <h2 className="font-semibold text-base">
              We can’t tell if request #{id} was {past[entry.action] ?? "decided"}
            </h2>
            <p>
              Your decision was sent, but no confirmation came back.
              {entry.action === "release" && " The change may already be running."} Check the status before
              doing anything else. Checking only reads your inbox and never sends the decision again.
            </p>
          </>
        ) : (
          <p>{note?.text}</p>
        )}
      </div>
      {entry && failed && !checking && (
        <p role="alert">Could not check the status. Nothing was sent. Try again when you’re connected.</p>
      )}
      {entry && (
        <Button variant="outline" disabled={checking} aria-busy={checking} onClick={onCheck}>
          {checking ? "Checking status…" : "Check status"}
        </Button>
      )}
    </Card>
  );
}
