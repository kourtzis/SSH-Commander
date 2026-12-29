import { getGetGovernanceQueryKey, useGetGovernance } from "@workspace/api-client-react";
import { Link } from "wouter";
export function useGovernance() {
  return useGetGovernance({
    query: { queryKey: getGetGovernanceQueryKey(), refetchInterval: 30000, retry: false },
  });
}
export function GovernanceSummary({ device }: { device?: number }) {
  const { data } = useGovernance();
  if (!data?.reviews) return null;
  const open = data.reviews.filter((r) => ["pending", "approved"].includes(r.state)).length;
  const results = data.findings.filter((f) => !device || device === f.routerId),
    attention = results.filter((f) => ["noncompliant", "unknown"].includes(f.status)).length;
  if (!results.length && (!open || device)) return null;
  return (
    <div className="flex flex-wrap gap-3 text-sm rounded-xl bg-card p-4 border">
      {!device && open > 0 && (
        <Link className="text-primary underline" href="/governance">
          Open approvals: {open}
        </Link>
      )}
      {!!results.length && (
        <Link className="underline" href={`/governance?tab=findings${device ? `&device=${device}` : ""}`}>
          Policy findings: {attention} need attention · {results.length} checked
        </Link>
      )}
    </div>
  );
}
