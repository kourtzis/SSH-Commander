import { afterEach, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useDecisions } from "../src/components/governance/approval-outcomes";

// The lock belongs to one account and one request, and only to this tab's memory.
const account = { id: 1 };
vi.mock("@/contexts/auth-context", () => ({ useAuth: () => ({ user: { id: account.id } }) }));

let root: Root;
let decisions: ReturnType<typeof useDecisions>;
function Probe() {
  decisions = useDecisions();
  return null;
}
afterEach(() => act(() => root.unmount()));

it("locks one request for one account, and forgets it on sign-out", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const client = new QueryClient();
  root = createRoot(document.createElement("div"));
  const signIn = (id: number) =>
    act(async () => {
      account.id = id;
      root.render(
        <QueryClientProvider client={client} key={id}>
          <Probe />
        </QueryClientProvider>,
      );
    });

  // The query cache tells components about a change in a later task.
  const run = (change: () => void) =>
    act(async () => {
      change();
      await new Promise((resolve) => setTimeout(resolve));
    });

  await signIn(1);
  await run(() => decisions.start(7, "approve", "pending"));
  // A late answer belongs to the account that sent the decision.
  const { answer } = decisions;
  expect([7, 8].map(decisions.has)).toEqual([true, false]);
  expect(decisions.all).toEqual({ 7: { action: "approve", from: "pending", status: "sending" } });

  await signIn(2);
  expect(decisions.has(7)).toBe(false);
  await run(() => answer(7, "unknown"));
  expect(decisions.all).toEqual({});

  await signIn(1);
  expect(decisions.all[7].status).toBe("unknown");

  await run(() => client.clear());
  await run(() => answer(7, "unknown"));
  expect(decisions.has(7)).toBe(false);
  expect([localStorage.length, sessionStorage.length]).toEqual([0, 0]);
});
