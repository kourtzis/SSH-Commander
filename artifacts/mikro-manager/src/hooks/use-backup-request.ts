import { z } from "zod/v4";
import { runBackups, type BackupRunInput } from "@workspace/api-client-react";
import { useSingleRequest, type Advice } from "@/hooks/use-single-request";

const accepted = z.object({ targeted: z.number() });

// Coverage and History say the same about a request that was not confirmed.
export const refusedTitle = "No backup was started";
export const unknownTitle = "We can’t tell if these backups started";
export { unconfirmed } from "@/hooks/use-single-request";

export function useBackupRequest(page: "coverage" | "history", viewerId: number) {
  // "targeted" is how many devices the server said it started.
  const request = useSingleRequest<{ targeted: number }>(`${page}-backup`, viewerId);
  return {
    ...request,
    send: (names: string[], data: BackupRunInput, confirms: (targeted: number) => boolean, advice: Advice) =>
      request.send(
        names,
        async (signal) => {
          const { targeted } = accepted.parse(await runBackups(data, { signal }));
          if (!confirms(targeted)) throw Error("Unconfirmed result");
          return { targeted };
        },
        advice,
      ),
  };
}
