// Classify transport failures at connection time only. Never inspect command
// output or treat an authentication failure or a running shell timeout as offline.
const unreachableCodes = new Set([
  "ECONNREFUSED",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ETIMEDOUT",
  "ENOTFOUND",
  "EAI_AGAIN",
]);
export function isUnreachable(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, level } = error as { code?: string; level?: string };
  return level === "client-timeout" || (typeof code === "string" && unreachableCodes.has(code));
}
