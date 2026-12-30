import { useRef, useState } from "react";
import { Link, useLocation, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth-context";
import { ApprovalInbox, RequestUnavailable } from "@/components/governance/approval-inbox";
import { Policies, History, Findings } from "@/components/governance/policies";
import { useGovernance } from "@/components/governance/summary";
import { ExceptionDeadlines } from "@/components/governance/exception-deadlines";
export default function Governance() {
  const { user } = useAuth(),
    [, navigate] = useLocation(),
    q = new URLSearchParams(useSearch());
  const admin = user?.role === "admin",
    review = !user?.scoped || user?.scopeOps?.some((x) => ["run", "review"].includes(x)),
    compliance = !user?.scoped || user?.scopeOps?.includes("compliance");
  const tabs = [
    ...(review ? ["Approvals"] : []),
    ...(compliance ? ["Findings", "History"] : []),
    ...(admin ? ["Policies", "Exceptions"] : []),
  ];
  // Without approval access there is no inbox to open the link in. Say so
  // instead of showing another tab, and don't load or ask about anything.
  const unavailable = q.has("review") && !review && ["approvals", null].includes(q.get("tab"));
  const tab = unavailable ? undefined : (tabs.find((t) => t.toLowerCase() === q.get("tab")) ?? tabs[0]);
  const firstTab = useRef<HTMLButtonElement>(null);
  return (
    <div className="space-y-5">
      <h1 className="font-bold text-2xl sm:text-3xl tracking-tight">Approvals & compliance</h1>
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Button
            key={t}
            ref={t === tabs[0] ? firstTab : undefined}
            aria-pressed={tab === t}
            className={tab === t ? "[.light_&]:bg-teal-700 [.light_&]:hover:bg-teal-800" : undefined}
            variant={tab === t ? "default" : "outline"}
            onClick={() => navigate(`/governance?tab=${t.toLowerCase()}`)}
          >
            {t}
          </Button>
        ))}
        {admin && (
          <Button asChild variant="outline">
            <Link href="/users">Manage access</Link>
          </Button>
        )}
      </div>
      {unavailable ? (
        <RequestUnavailable>
          {compliance ? (
            <Link replace href="/governance?tab=findings" onClick={() => firstTab.current?.focus()}>
              View findings
            </Link>
          ) : (
            <Link replace href="/">
              Go to My fleet
            </Link>
          )}
        </RequestUnavailable>
      ) : q.get("tab") === "exceptions" ? (
        admin && user ? (
          <ExceptionDeadlines key={user.id} viewerId={user.id} />
        ) : (
          <p role="alert">Only administrators can review exception deadlines.</p>
        )
      ) : (
        <GovernanceBody key={tab === "Policies" ? q.toString() : "overview"} tab={tab} q={q} />
      )}
    </div>
  );
}

// Deadlines do not need the approval inbox. Mount the normal overview only
// when leaving the report, and confirm linked policy revisions on a fresh read.
function GovernanceBody({ tab, q }: { tab: string | undefined; q: URLSearchParams }) {
  const [notice, setNotice] = useState("");
  const { data, isError, refetch, isFetchedAfterMount } = useGovernance();
  if (isError)
    return (
      <p role="alert">
        Could not load your approvals and policies. <Button onClick={() => refetch()}>Retry</Button>
      </p>
    );
  if (!data?.reviews) return <p role="status">Loading requests…</p>;
  if (tab === "Policies" && (q.has("policy") || q.has("revision"))) {
    if (!isFetchedAfterMount) return <p role="status">Checking the policy revision…</p>;
    const selected = data.policies.find(
      (p) => !p.retiredAt && String(p.id) === q.get("policy") && String(p.revision) === q.get("revision"),
    );
    return (
      <div className="space-y-4">
        <Link className="underline" href="/governance?tab=exceptions">
          Back to exceptions
        </Link>
        {notice ? (
          <p role="status">{notice}</p>
        ) : selected ? (
          <Policies
            key={`${selected.id}:${selected.revision}`}
            policies={[selected]}
            focus={selected}
            onCompleted={setNotice}
          />
        ) : (
          <p role="alert">
            This policy revision changed, was retired or is unavailable. Review the current deadlines.
          </p>
        )}
      </div>
    );
  }
  if (tab === "Approvals")
    return (
      <ApprovalInbox
        reviews={data.reviews}
        settings={data.settings}
        link={q.get("review")}
        fresh={isFetchedAfterMount}
      />
    );
  if (tab === "Findings") return <Findings rows={data.findings} device={Number(q.get("device"))} />;
  if (tab === "History") return <History policy={Number(q.get("policy"))} />;
  return tab === "Policies" ? <Policies policies={data.policies} /> : null;
}
