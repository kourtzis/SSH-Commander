import { Router, type IRouter } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod/v4";
import { getCurrentUser, requireAuth } from "../lib/auth.js";
import { childLogger } from "../lib/logger.js";
import { PolicyError } from "../lib/rollout-policy.js";
import { firmwareInventory } from "../lib/firmware-inventory.js";

const log = childLogger("firmware-inventory");
const router: IRouter = Router();
const filters = z.strictObject({
  group: z
    .string()
    .regex(/^(all|ungrouped|[1-9]\d{0,9})$/)
    .refine((g) => g === "all" || g === "ungrouped" || Number(g) <= 2147483647)
    .default("all"),
  mixed: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  observed: z.enum(["any", "older", "undated"]).default("any"),
  days: z
    .string()
    .regex(/^[1-9]\d{0,3}$/)
    .transform(Number)
    .refine((n) => n <= 3650)
    .default(30),
  page: z
    .string()
    .regex(/^[1-9]\d{0,9}$/)
    .transform(Number)
    .refine((n) => n <= 2147483647)
    .default(1),
  bucket: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
});
// This projection is independent of upgrade runs and does not accept
// target lists. Permissions and visible metadata are recomputed on each read.
router.get(
  "/firmware-inventory",
  rateLimit({
    limit: 45,
    windowMs: 60_000,
    keyGenerator: async (req) => String((await getCurrentUser(req))?.id ?? "guest"),
    message: { error: "Wait a minute before refreshing inventory." },
  }),
  async (req, res) => {
    requireAuth(req);
    res.set("Cache-Control", "private, no-store");
    const user = await getCurrentUser(req);
    if (!user) {
      res.status(401).json({ error: "Sign in required." });
      return;
    }
    const parsed = filters.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid inventory selection." });
      return;
    }
    try {
      res.json(await firmwareInventory(user.id, parsed.data));
    } catch (error) {
      if (error instanceof PolicyError) {
        res.status(error.status).json({ error: "Inventory selection unavailable." });
        return;
      }
      log.warn("Could not read complete recorded inventory");
      res.status(503).json({ error: "Inventory unavailable. Try again." });
    }
  },
);
export default router;
