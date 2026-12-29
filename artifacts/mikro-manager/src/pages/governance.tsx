import { Link, useLocation, useSearch } from "wouter";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth-context";
import { ApprovalInbox } from "@/components/governance/approval-inbox";
import { Policies, History, Findings } from "@/components/governance/policies";
import { useGovernance } from "@/components/governance/summary";
export default function Governance() {
  const { user } = useAuth(),
    [, navigate] = useLocation(),
    q = new URLSearchParams(useSearch());
  const { data, isError, refetch } = useGovernance();
  const admin = user?.role === "admin",
    review = !user?.scoped || user?.scopeOps?.some((x) => ["run", "review"].includes(x)),
    compliance = !user?.scoped || user?.scopeOps?.includes("compliance");
  const tabs = [
    ...(review ? ["Approvals"] : []),
    ...(compliance ? ["Findings", "History"] : []),
    ...(admin ? ["Policies"] : []),
  ];
  const tab = tabs.find((t) => t.toLowerCase() === q.get("tab")) ?? tabs[0];
  if (isError)
    return (
      <p role="alert">
        Could not load your approvals and policies. <Button onClick={() => refetch()}>Retry</Button>
      </p>
    );
  if (!data?.reviews) return <p role="status">Loading requests…</p>;
  return (
    <div className="space-y-5">
      <h1 className="font-bold text-2xl sm:text-3xl tracking-tight">Approvals & compliance</h1>
      <div className="flex flex-wrap gap-2">
        {tabs.map((t) => (
          <Button
            key={t}
            aria-pressed={tab === t}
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
      {tab === "Approvals" && (
        <ApprovalInbox reviews={data.reviews} settings={data.settings} initial={Number(q.get("review"))} />
      )}
      {tab === "Findings" && <Findings rows={data.findings} device={Number(q.get("device"))} />}
      {tab === "History" && <History policy={Number(q.get("policy"))} />}
      {tab === "Policies" && <Policies policies={data.policies} />}
    </div>
  );
}
