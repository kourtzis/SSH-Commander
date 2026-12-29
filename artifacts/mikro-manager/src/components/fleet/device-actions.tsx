import { useState } from "react";
import { Link, useLocation } from "wouter";
import { Archive, Play, Rocket, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth-context";

// History state belongs to this navigation, not a shared or stale localStorage
// selection. Avoid putting long target lists or device identifiers in URLs.
export function useDeviceTargets() {
  const { user } = useAuth();
  const [ids] = useState<number[]>(() => {
    const state = window.history.state;
    const targets: unknown = state?.deviceTargets;
    if (
      !user ||
      state?.actorId !== user.id ||
      !Array.isArray(targets) ||
      !targets.every((id) => Number.isSafeInteger(id) && id > 0 && id <= 2147483647)
    )
      return [];
    return [...new Set<number>(targets)];
  });
  return ids;
}

export function recordParam(name: string) {
  const value = new URLSearchParams(window.location.search).get(name);
  return value && /^[1-9]\d{0,9}$/.test(value) && Number(value) <= 2147483647 ? Number(value) : null;
}

export function DeviceActions({ ids, compact = false }: { ids: number[]; compact?: boolean }) {
  const { user } = useAuth();
  const [, navigate] = useLocation();
  const admin = user?.role === "admin";
  const size = compact ? "sm" : "default";
  function review(path: string) {
    navigate(path, { state: { actorId: user?.id, deviceTargets: [...new Set(ids)] } });
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size={size} onClick={() => review("/jobs/new")}>
        <Play />
        Run job
      </Button>
      {ids.length === 1 && (!user?.reviewJobs && (admin || user?.canTerminal)) && (
        <Button asChild size={size} variant="outline">
          <Link href={`/routers/${ids[0]}/terminal`}>
            <Terminal />
            Terminal
          </Link>
        </Button>
      )}
      <Button size={size} variant="outline" onClick={() => review("/backups")}>
        <Archive />
        Back up
      </Button>
      {admin && (
        <Button size={size} variant="outline" onClick={() => review("/upgrades")}>
          <Rocket />
          Plan upgrade
        </Button>
      )}
    </div>
  );
}
