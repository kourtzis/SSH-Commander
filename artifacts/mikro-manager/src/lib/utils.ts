import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { format } from "date-fns";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatDate(dateString: string | undefined | null) {
  if (!dateString) return "N/A";
  try {
    return format(new Date(dateString), "MMM d, yyyy HH:mm:ss");
  } catch (e) {
    return dateString;
  }
}

// The server checks every 5 minutes, so an older result means that checks are late
// or have stopped. It no longer says whether the device is reachable now.
// "serverTime" comes with the same reply, because this computer's clock can be wrong.
// Only an API from before that field is judged by the local clock.
export const STALE_CHECK_MINUTES = 15;
export function isStaleCheck(checkedAt: string | undefined | null, serverTime?: string) {
  const now = serverTime ? Date.parse(serverTime) : Date.now();
  return !!checkedAt && now - Date.parse(checkedAt) > STALE_CHECK_MINUTES * 60000;
}

export function extractTags(scriptCode: string): string[] {
  const matches = scriptCode.match(/\{\{([A-Z0-9_]+)\}\}/g);
  if (!matches) return [];
  return [...new Set(matches.map(m => m.replace(/[{}]/g, '')))];
}
