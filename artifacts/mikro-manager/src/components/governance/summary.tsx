import { getGetGovernanceQueryKey, useGetGovernance } from "@workspace/api-client-react";
import { Link } from "wouter";
import { NextActions } from "./next-actions";
export function useGovernance() {
  return useGetGovernance({
    query: {
      queryKey: getGetGovernanceQueryKey(),
      refetchOnMount: "always",
      refetchInterval: 30000,
      retry: false,
    },
  });
}
export function GovernanceSummary({ device }: { device?: number }) {
  return device === undefined ? <NextActions /> : <DeviceFindings device={device} />;
}

function DeviceFindings({ device }: { device: number }) {
  const { data, isError } = useGovernance();
  if (isError || !data?.findings) return null;
  const results = data.findings.filter((f) => device === f.routerId),
    attention = results.filter((f) => ["noncompliant", "unknown"].includes(f.status)).length;
  if (!results.length) return null;
  return (
    <div className="flex flex-wrap gap-3 text-sm rounded-xl bg-card p-4 border">
      <Link className="underline" href={`/governance?tab=findings&device=${device}`}>
        Policy findings: {attention} need attention · {results.length} checked
      </Link>
    </div>
  );
}
