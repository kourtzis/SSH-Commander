import type {
  BookVersion,
  ChangeDecision,
  ChangeInspection,
  ChangePreviewInput,
  ChangeRecord,
  ChangeReview,
  DeviceHealth,
  DeviceOverview,
  JobBlueprintRecord,
  Proposal,
  SaveRunbookInput,
  TopologyInventory,
  User,
} from "@workspace/api-client-react";

// The longest allowed site name, with no natural line break.
export const longSite = "West".padEnd(64, "W");
const inventory: TopologyInventory = {
  devices: [
    { id: 1, name: "North", address: "192.0.2.1", site: longSite, health: "reachable", affected: false },
    { id: 2, name: "South", address: "192.0.2.2", site: longSite, health: "stale", affected: false },
    { id: 3, name: "West", address: "192.0.2.3", site: "Yard", health: "unknown", affected: false },
  ],
  links: [{ a: 1, b: 2, label: "Trunk A" }],
};

export function largeInventory(): TopologyInventory {
  // Searching for routers drops a middle device, not the last row. The
  // switch appears on both sides of a link so both endpoints must be checked.
  return {
    devices: Array.from({ length: 151 }, (_, i) => {
      const id = i + 1;
      return {
        id,
        name: id === 75 ? "Switch 075" : `Router ${String(id).padStart(3, "0")}`,
        address: `192.0.2.${id}`,
        site: "Lab",
        health: "reachable",
        affected: false,
      };
    }),
    links: [
      { a: 1, b: 151, label: "Backbone" },
      { a: 1, b: 75, label: "West uplink" },
      { a: 75, b: 151, label: "East uplink" },
    ],
  };
}

// A ring of four devices: 1-2-3-4-1. When device 3 goes stale, its two links
// must go with it while the other two stay.
export function ringInventory(third: "reachable" | "stale" = "reachable"): TopologyInventory {
  return {
    devices: [1, 2, 3, 4].map((id) => ({
      id,
      name: `Node ${id}`,
      address: `192.0.2.${id}`,
      site: "Ring",
      health: id === 3 ? third : "reachable",
      affected: false,
    })),
    links: [
      { a: 1, b: 2, label: "North side" },
      { a: 2, b: 3, label: "East side" },
      { a: 3, b: 4, label: "South side" },
      { a: 1, b: 4, label: "West side" },
    ],
  };
}

const createdAt = new Date().toISOString();
const expires = new Date(Date.parse(createdAt) + 86_400_000).toISOString();
const accounts = {
  requester: { id: 1, username: "requester", role: "operator", createdAt },
  reviewer: { id: 2, username: "reviewer", role: "admin", createdAt },
  // Limited accounts without approval access. The server lists them no requests.
  auditor: { id: 3, username: "auditor", role: "operator", createdAt, scoped: true, scopeOps: ["view", "compliance"] },
  viewer: { id: 4, username: "viewer", role: "operator", createdAt, scoped: true, scopeOps: ["view"] },
} satisfies Record<string, User>;
export type Actor = keyof typeof accounts;

const inspectionErrors = {
  403: "This operation is not available for your account or targets.",
  409: "Targets, change or schedule changed. Withdraw this request and submit it again.",
  503: "Service unavailable.",
};
export type InspectionError = keyof typeof inspectionErrors;
// "reply" and "gateway" lose the answer to a saved decision. "request" never
// reaches the server, and "refused" is an ordinary, confirmed failure.
export type DecisionLoss = "reply" | "gateway" | "request" | "refused";

const template: JobBlueprintRecord = {
  id: 12,
  revision: 3,
  definition: {
    name: "Branch identity",
    scriptCode: "/system identity set name={{node}}",
    inputs: [{ name: "node", kind: "text" }],
    targetRouterIds: [1],
    targetGroupIds: [],
    autoConfirm: true,
    timeoutSeconds: 60,
    retryCount: 0,
    retryBackoffSeconds: 0,
    settings: {
      strategy: "staged",
      canary: 1,
      batchSize: 1,
      delaySeconds: 0,
      stopAt: 1,
      requireContinue: true,
      preBackup: false,
      validateContains: "",
      notify: "none",
    },
  },
};
const original: BookVersion = {
  id: 8,
  version: 1,
  series: "identity",
  createdAt,
  configuration: template.definition,
  definition: {
    title: "Branch names",
    templateId: template.id,
    revision: template.revision,
    bindings: [{ name: "node", source: "input" }],
    steps: ["health", "review", "change", "validate"],
    age: 60,
    failure: "hold",
    verifyBackup: false,
    checkPolicy: false,
  },
};

function proposal(book: BookVersion, { values, sourceId }: ChangePreviewInput): Proposal {
  const device = inventory.devices[0];
  return {
    bookId: book.id,
    steps: book.definition.steps,
    settings: template.definition.settings,
    templateName: template.definition.name,
    revision: template.revision,
    devices: [
      {
        ...device,
        batch: 1,
        before: `name=${sourceId ? "north-new" : "north-old"}`,
        after: `name=${values.node}`,
        backup: sourceId ? 29 : 27,
        policy: "passed",
      },
    ],
    fingerprint: `plan-${book.id}-${values.node}`,
    overlaps: [],
    overlapMore: false,
    overlapToken: `now-${book.id}-${values.node}`,
    plannedEnd: new Date(Date.parse(createdAt) + 3_600_000).toISOString(),
    missing: [],
    warnings: [],
    windowOpen: true,
  };
}

function record(book: BookVersion, input: ChangePreviewInput): ChangeRecord {
  const id = input.sourceId ? 5 : 4;
  return {
    summary: {
      id,
      owner: accounts.requester.id,
      bookId: book.id,
      version: book.version,
      title: book.definition.title,
      ids: [1],
      sourceId: input.sourceId,
      jobId: id + 2,
      reviewId: id + 3,
      state: "review",
      paused: false,
      due: createdAt,
      createdAt,
    },
    plan: proposal(book, input),
    devices: [{ id: 1, batch: 1, status: "pending", health: "reachable", policy: "passed" }],
    review: "pending",
    expires,
    history: [{ at: createdAt, actor: accounts.requester.id, label: "Requested independent review" }],
    snapshots: [],
    events: [],
  };
}

function approve(change: ChangeRecord) {
  change.review = "approved";
  change.reviewer = accounts.reviewer.id;
  change.decided = createdAt;
}

function complete(change: ChangeRecord) {
  approve(change);
  change.review = "released";
  change.released = createdAt;
  change.summary.state = "completed";
  change.devices[0].status = "success";
  change.history.push({ at: createdAt, label: "Verification passed" });
}

function hold(gates: Map<number, Promise<void>>, id: number) {
  if (gates.has(id)) throw new Error(`Response for review ${id} already held`);
  let unblock!: () => void;
  gates.set(
    id,
    new Promise<void>((resolve) => {
      unblock = resolve;
    }),
  );
  return () => {
    gates.delete(id);
    unblock();
  };
}

// One in-memory transport per test, shared only by that test's two actors.
// Advance the review on explicit decisions, never on a read or a preview.
export function createTransport(
  initial: "empty" | "pending" | "approved" | "completed" = "empty",
  topology = inventory,
) {
  const books = [original];
  const changes: ChangeRecord[] = [];
  const writes: { actor: Actor; path: string; body: unknown }[] = [];
  const failures = new Map<number, InspectionError>();
  function setInspectionError(id: number, status: InspectionError | null) {
    if (status === null) failures.delete(id);
    else failures.set(id, status);
  }
  const held = new Map<number, Promise<void>>();
  const queued = new Map<number, Promise<void>>();
  const decisions = new Map<number, Promise<void>>();
  const inbox = new Map<number, Promise<void>>();
  const losses = new Map<number, DecisionLoss>();
  let inboxDown = false;
  if (initial !== "empty") {
    const previous = record(original, { bookId: original.id, values: { node: "north-new" } });
    if (initial === "approved") approve(previous);
    if (initial === "completed") complete(previous);
    changes.push(previous);
  }

  function resolve(actor: Actor, method: string, path: string, body?: unknown) {
    const mine = actor === "requester";
    const listed = mine || actor === "reviewer" ? changes : [];
    if (method === "GET") {
      const inspected = changes.find((c) => path === `/api/governance/reviews/${c.summary.reviewId}`);
      const device = topology.devices.find((d) =>
        [`/api/routers/${d.id}/overview`, `/api/fleet/devices/${d.id}`].includes(path),
      );
      switch (path) {
        case "/api/auth/me":
          return accounts[actor];
        case "/api/tasks/parked":
          return [];
        case "/api/fleet/inbox":
          return { items: [], total: 0, unread: 0 };
        case "/api/sidebar-pins":
          return { viewerId: accounts[actor].id, pins: [] };
        case "/api/sidebar-sections":
          return { viewerId: accounts[actor].id, sections: {} };
        case `/api/routers/${device?.id}/overview`:
          return {
            id: device!.id,
            name: device!.name,
            ipAddress: device!.address,
            sshPort: 22,
            createdAt,
            vendor: null,
            model: null,
            description: null,
            osVersion: null,
            lastFingerprintAt: null,
            reachable: true,
            lastCheckAt: createdAt,
            driftedCount: null,
            activity: [],
          } satisfies DeviceOverview;
        case `/api/fleet/devices/${device?.id}`:
          return {
            settings: { enabled: false, intervalMinutes: 15 },
            supported: false,
            stale: false,
            status: "unknown",
            outages: [],
            history: [],
            uptime: [],
          } satisfies DeviceHealth;
        case "/api/job-templates":
          return [template];
        case "/api/orchestration/topology":
          return topology;
        case "/api/orchestration":
          return { books, changes: changes.map((c) => c.summary), more: false };
        case "/api/governance/history":
          return [];
        case "/api/governance":
          return {
            settings: { jobs: false, upgrades: false, hours: 24 },
            findings: [],
            policies: [],
            reviews: listed.map(
              (c): ChangeReview => ({
                id: c.summary.reviewId!,
                state: c.review!,
                kind: "job",
                by: accounts.requester.username,
                jobId: c.summary.jobId,
                count: 1,
                createdAt,
                expiresAt: expires,
                mine,
                canReview: !mine,
                reviewer: c.reviewer,
                decidedAt: c.decided,
                releasedAt: c.released,
              }),
            ),
          };
        case `/api/governance/reviews/${inspected?.summary.reviewId}`: {
          const { summary, plan } = inspected!;
          return {
            name: summary.title,
            risk: `Change #${summary.id} · ${summary.title} v${summary.version} · template #12 revision 3.`,
            settings: { rollout: plan.settings },
            targets: plan.devices.map(({ id, name, address, before, after }) => ({
              id,
              name,
              address,
              before,
              change: `/system identity set ${after}`,
            })),
          } satisfies ChangeInspection;
        }
      }
      const found = changes.find((c) => path === `/api/orchestration/changes/${c.summary.id}`);
      if (found) return found;
    }
    if (method === "POST") {
      if (mine && path === "/api/orchestration/books") {
        const saved = {
          ...original,
          id: 9,
          series: "new",
          definition: (body as SaveRunbookInput).definition,
        };
        books.unshift(saved);
        return saved;
      }
      const input = body as ChangePreviewInput;
      const book = books.find((b) => b.id === input.bookId);
      if (mine && book && path === "/api/orchestration/preview") return proposal(book, input);
      if (mine && book && path === "/api/orchestration/submit") {
        const next = record(book, input);
        changes.unshift(next);
        return { id: next.summary.id };
      }
      const change = changes.find((c) => c.summary.reviewId === (body as ChangeDecision).id);
      if (change && path === "/api/governance/decision") {
        const { summary } = change;
        const { id, action, reason } = body as ChangeDecision;
        // Only a confirmed mismatch permits closing an uninspectable request.
        const failure = failures.get(id);
        if (failure && (failure !== 409 || (action !== "reject" && action !== "withdraw"))) {
          throw new Error(`Unexpected decision after inspection ${failure}: ${action}`);
        }
        const open = change.review === "pending" || change.review === "approved";
        const reject =
          !mine && change.review === "pending" && action === "reject" && reason.trim().length >= 3;
        if (id === summary.reviewId && open && (reject || (mine && action === "withdraw"))) {
          change.review = change.summary.state = reject ? "rejected" : "withdrawn";
          if (reject) {
            change.reviewer = accounts.reviewer.id;
            change.decided = createdAt;
          }
          return { id };
        }
        if (id === summary.reviewId && !mine && action === "approve" && change.review === "pending") {
          approve(change);
          return { id };
        }
        if (id === summary.reviewId && mine && action === "release" && change.review === "approved") {
          complete(change);
          return { id, jobId: summary.jobId };
        }
      }
    }
    throw new Error(`Unexpected simulated request: ${actor} ${method} ${path}`);
  }
  async function respond(actor: Actor, method: string, path: string, body?: unknown) {
    // Recorded on arrival, whatever happens to the request or its reply.
    if (method === "POST") writes.push({ actor, path, body });
    if (method === "GET" && path === "/api/governance") {
      await inbox.get(0);
      if (inboxDown) return { status: 503, json: { error: "Service unavailable." } };
    }
    if (method === "POST" && path === "/api/governance/decision") {
      const { id } = body as ChangeDecision;
      const loss = losses.get(id);
      losses.delete(id);
      await queued.get(id);
      const json = loss === "request" || loss === "refused" ? null : resolve(actor, method, path, body);
      await decisions.get(id);
      if (loss === "refused") return { status: 403, json: { error: "Request closed or expired." } };
      if (loss === "gateway") return { status: 502, json: { error: "Bad gateway" } };
      return loss ? "dropped" : { status: 200, json };
    }
    const inspection = /^\/api\/governance\/reviews\/(\d+)$/.exec(path);
    if (method === "GET" && inspection) {
      const id = Number(inspection[1]);
      await held.get(id);
      const status = failures.get(id);
      if (status) return { status, json: { error: inspectionErrors[status] } };
    }
    return { status: 200, json: resolve(actor, method, path, body) };
  }
  return {
    respond,
    writes,
    holdInspection: (id: number) => hold(held, id),
    // The server has saved the decision. Only its reply is late.
    holdDecision: (id: number) => hold(decisions, id),
    // The server has the decision but has not saved it, so the inbox is unchanged.
    queueDecision: (id: number) => hold(queued, id),
    // A second open request, #8, listed above #7.
    addRequest() {
      changes.unshift(record(original, { bookId: original.id, sourceId: 4, values: { node: "north-old" } }));
    },
    holdInbox: () => hold(inbox, 0),
    expires,
    expireReview(id: number) {
      const change = changes.find((c) => c.summary.reviewId === id);
      if (!change || !["pending", "approved"].includes(change.review ?? "")) {
        throw new Error(`No open review ${id}`);
      }
      change.review = change.summary.state = "expired";
    },
    setInspectionError,
    // Affects only the next decision for this request.
    loseDecision: (id: number, loss: DecisionLoss) => void losses.set(id, loss),
    setInboxDown(down: boolean) {
      inboxDown = down;
    },
    // What the next inventory read returns.
    setTopology(next: TopologyInventory) {
      topology = next;
    },
  };
}
