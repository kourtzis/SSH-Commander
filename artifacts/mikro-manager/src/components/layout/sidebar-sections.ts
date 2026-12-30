import { useEffect } from "react";
import { skipToken, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod/v4";
import {
  getGetSidebarSectionsQueryKey,
  saveSidebarSections,
  useGetSidebarSections,
  type SidebarSectionChangesSections as Changes,
  type SidebarSections,
  type User,
} from "@workspace/api-client-react";

export type SectionId = keyof SidebarSections["sections"];

const choice = z.boolean().optional();
const response = z.object({
  viewerId: z.number().int().positive(),
  sections: z.object({ fleet: choice, automation: choice, maintenance: choice, administration: choice }),
});

// Changes the server has not confirmed yet. They sit beside the query results,
// so they outlast a page change or a closed phone menu, and leave at sign-out.
type Unsaved = { changes: Changes; sending: boolean; failed: boolean };
const nothing: Unsaved = { changes: {}, sending: false, failed: false };

// "path" is the open page: moving to another one tries an unsaved change again.
export function useSectionChoices(user: User | null, path: string) {
  const client = useQueryClient();
  const viewerId = user?.scoped ? undefined : user?.id;
  // Results belong to this exact account and access. Never reuse another's.
  const identity = JSON.stringify([user?.id, user?.role, user?.accessRevision]);
  const queryKey = [...getGetSidebarSectionsQueryKey(), identity];
  const unsavedKey = ["sidebar-sections-unsaved", identity];
  const report = useGetSidebarSections({
    query: {
      queryKey,
      enabled: !!viewerId,
      staleTime: 15000,
      retry: false,
      refetchOnWindowFocus: "always",
    },
  });
  const { data: unsaved = nothing } = useQuery<Unsaved>({
    queryKey: unsavedKey,
    queryFn: skipToken,
    gcTime: Infinity,
  });
  const result = report.isSuccess && !report.isPlaceholderData ? response.safeParse(report.data) : null;
  const saved = result?.success && result.data.viewerId === viewerId ? result.data.sections : {};
  const choices: Changes = { ...saved, ...unsaved.changes };

  const read = () => client.getQueryData<Unsaved>(unsavedKey);
  const write = (next: Unsaved) => client.setQueryData<Unsaved>(unsavedKey, next);

  // One request at a time, carrying everything changed since the last one, so
  // quick changes cannot arrive out of order.
  async function send() {
    let pending = read();
    if (!viewerId || pending?.sending) return;
    while (pending && Object.keys(pending.changes).length) {
      const sent = pending.changes;
      write({ changes: sent, sending: true, failed: false });
      let failed = false;
      try {
        const reply = response.parse(
          await saveSidebarSections(
            { viewerId, sections: sent },
            // Let the request finish if the page is reloaded or closed.
            { signal: AbortSignal.timeout(15000), keepalive: true },
          ),
        );
        if (reply.viewerId !== viewerId) throw Error("Account changed");
        // An older read must not replace this answer. After sign-out there is
        // nothing left to update.
        if (!read()) return;
        await client.cancelQueries({ queryKey });
        client.setQueryData(queryKey, reply);
      } catch {
        failed = true;
      }
      const latest = read();
      if (!latest) return;
      const changes = failed
        ? latest.changes
        : Object.fromEntries(
            Object.entries(latest.changes).filter(([id, open]) => sent[id as SectionId] !== open),
          );
      pending = write({ changes, sending: false, failed });
      if (failed) return;
    }
  }
  function change(changes: Changes) {
    const { changes: earlier, sending } = read() ?? nothing;
    write({ changes: { ...earlier, ...changes }, sending, failed: false });
    void send();
  }
  useEffect(() => {
    if (read()?.failed) void send();
  }, [path, identity]);

  return { choices, change, failed: unsaved.failed };
}
