import { useGetOpenBackups, getGetOpenBackupsQueryKey } from "@workspace/api-client-react";
import { z } from "zod/v4";
import { Button } from "@/components/ui/button";
import { OpenBackup, OpenBackupWarning } from "./coverage-backup";

const id = z.number().int().positive();
// A successful reply alone does not prove that the queue was read.
const list = z.object({
  complete: z.literal(true),
  items: z.array(
    z.object({ id, name: z.string(), openBackup: z.enum(["waiting", "running"]), groupIds: z.array(id) }),
  ),
});

// Only informs: it never changes the targets or holds back Start Backup. Mount
// it with the window, so that every opening reads the queue again.
export function RunBackupCheck({
  scope,
  routerIds,
  groupIds,
  active,
}: {
  scope: string;
  routerIds: number[];
  groupIds: number[];
  active: boolean;
}) {
  const read = useGetOpenBackups({
    query: {
      queryKey: [...getGetOpenBackupsQueryKey(), scope],
      enabled: active,
      // The queue moves on while the operator is still choosing. After a failed
      // read, the message stays still until Check again or a return to the page.
      refetchInterval: (query) => query.state.status === "success" && 15_000,
      retry: false,
      staleTime: 0,
      gcTime: 0,
    },
  });
  const queue = read.isSuccess ? list.safeParse(read.data).data : undefined;
  const open = queue?.items.filter(
    (d) => routerIds.includes(d.id) || d.groupIds.some((group) => groupIds.includes(group)),
  );
  const chosen = routerIds.length + groupIds.length;
  const only = chosen === 1 && !groupIds.length;
  const checking = !open && read.isPending && read.isFetching;
  return (
    <div className="space-y-2 text-sm">
      {/* Always present, so that screen readers announce what appears in it. */}
      <div role="status">
        {!chosen ? null : checking ? (
          <p className="text-muted-foreground">Checking for backups that are waiting or running…</p>
        ) : !open ? (
          <p className="rounded-lg border border-amber-500/60 bg-amber-500/10 px-3 py-2">
            We can’t tell if {only ? "this device already has" : "these devices already have"} a backup waiting or
            running. You can still start, but {only ? "it" : "they"} may get another one.
          </p>
        ) : (
          open.length > 0 && <OpenBackupWarning open={open.length} only={only} />
        )}
      </div>
      {chosen > 0 && !checking && !open && (
        <Button size="sm" variant="outline" disabled={read.isFetching} onClick={() => void read.refetch()}>
          Check again
        </Button>
      )}
      {!!chosen && !!open?.length && (
        <ul
          tabIndex={0}
          aria-label="Devices with a backup waiting or running"
          className="max-h-40 divide-y overflow-y-auto rounded-lg border focus-visible:ring-2 focus-visible:ring-ring"
        >
          {open.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-x-3 px-3 py-2 [overflow-wrap:anywhere]"
            >
              <span className="min-w-0">{d.name}</span>
              <OpenBackup device={d} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
