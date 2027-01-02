import { z } from "zod/v4";
import { createUpgradeRun, type UpgradeRunInput } from "@workspace/api-client-react";
import { useSingleRequest } from "@/hooks/use-single-request";

export const refusedTitle = "No upgrade was started";
export const unknownTitle = "We can’t tell if this upgrade started";

const id = z.number().int().positive();
// Either held for approval, or a run that has started.
const accepted = z.union([z.object({ reviewId: id }), z.object({ id, totalTasks: z.number() })]);

export function useUpgradeRequest(viewerId: number) {
  const request = useSingleRequest<{ held: boolean }>("upgrade", viewerId);
  return {
    ...request,
    send: (names: string[], data: UpgradeRunInput & { routerIds: number[]; groupIds: number[] }) =>
      request.send(
        names,
        async (signal) => {
          const reply = accepted.parse(await createUpgradeRun(data, { signal }));
          if ("reviewId" in reply) return { held: true };
          // Only the server knows how many devices a group adds.
          const expected = data.routerIds.length;
          const n = reply.totalTasks;
          if (data.groupIds.length ? n < Math.max(1, expected) : n !== expected) throw Error("Unconfirmed result");
          return { held: false };
        },
        {
          missing: "Check your targets, then try again.",
          other: "Check that your targets include at least one device, then try again.",
        },
      ),
  };
}
