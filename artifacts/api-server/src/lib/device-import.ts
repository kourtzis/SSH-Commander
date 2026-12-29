import { isIP } from "node:net";
import { z } from "zod";
import { PreviewRouterImportBody, type ImportRouterResult } from "@workspace/api-zod";

type Inventory = { name: string; ipAddress: string; sshPort: number };
type Device = Inventory & { sshUsername: string; sshPassword?: string; description?: string };
export type Candidate = { result: ImportRouterResult; device?: Device };
const collection = z.object({ routers: z.array(z.unknown()).min(1).max(10_000) }).strict();
const preview = PreviewRouterImportBody.shape.routers.element.strict();
const write = preview.extend({ sshPassword: z.string().optional() }).strict();
const issues = {
  cell: "Use plain text or numbers instead of formulas or special cells.",
  password: "Invalid password field. Use at most 1,024 characters without control characters.",
  columns: "The number of columns does not match the header.",
};
const controls = /[\u0000-\u001f\u007f]/;
const validText = (s: string, max: number) =>
  s.length <= max && !controls.test(s) && !/[\ud800-\udfff]/u.test(s);

// No lookup, DNS resolution or connection. Format IPv6 literals only after
// validation; a general URL parser would accept paths, credentials or ports.
export function normalizeHost(raw: string) {
  let host = raw.trim().toLowerCase();
  if (!host || host.length > 254 || host.includes("%")) return null;
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
    if (isIP(host) !== 6) return null;
  }
  if (isIP(host) === 6) return new URL(`http://[${host}]`).hostname.slice(1, -1);
  host = host.replace(/\.$/, "");
  if (isIP(host) === 4) return host;
  if (
    !host ||
    host.length > 253 ||
    /^[\d.]+$/.test(host) ||
    host.split(".").every((s) => /^(?:0x[0-9a-f]+|\d+)$/.test(s))
  )
    return null;
  if (!host.split(".").every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
  return host;
}
const endpoint = (host: string, port: number) => `${host}|${port}`;

// Separate row-level errors from malformed row references: an ambiguous
// reference invalidates the whole request, never a different spreadsheet row.
export function parseImport(body: unknown, commit: boolean): Candidate[] | null {
  const parsed = collection.safeParse(body);
  if (!parsed.success) return null;
  const refs = new Set<number>();
  const rows: Candidate[] = [];
  for (const [index, raw] of parsed.data.routers.entries()) {
    const sourceRow = raw && typeof raw === "object" && "sourceRow" in raw ? raw.sourceRow : index + 2;
    if (
      typeof sourceRow !== "number" ||
      !Number.isInteger(sourceRow) ||
      sourceRow < 2 ||
      sourceRow > 1048576 ||
      refs.has(sourceRow)
    )
      return null;
    refs.add(sourceRow);
    const invalid = (error: string) => rows.push({ result: { index, sourceRow, status: "invalid", error } });
    const row = (commit ? write : preview).safeParse(raw);
    if (!row.success) {
      invalid("Missing or unsupported fields. Check the column mapping.");
      continue;
    }
    const item = row.data;
    const name = item.name.trim();
    const ipAddress = normalizeHost(item.ipAddress);
    const sshUsername = item.sshUsername?.trim() || "admin";
    const description = item.description?.trim() || undefined;
    const sshPassword =
      "sshPassword" in item && typeof item.sshPassword === "string"
        ? item.sshPassword || undefined
        : undefined;
    const port = String(item.sshPort ?? "").trim() || "22";
    if (item.sourceError) invalid(issues[item.sourceError]);
    else if (!name || !validText(name, 128)) invalid("Provide a name of 1–128 characters.");
    else if (!ipAddress) invalid("Provide a valid IP address or hostname, without a port.");
    else if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)
      invalid("SSH port must be a whole number from 1 to 65535.");
    else if (!validText(sshUsername, 128)) invalid("Invalid SSH username (maximum 128 characters).");
    else if (sshPassword && !validText(sshPassword, 1024)) invalid(issues.password);
    else if (description && !validText(description, 1000))
      invalid("Use a single-line description of at most 1,000 characters.");
    else
      rows.push({
        result: { index, sourceRow, status: "new" },
        device: { name, ipAddress, sshPort: Number(port), sshUsername, description, sshPassword },
      });
  }
  return rows;
}

// The unique name index protects job lookups. Do not use names as endpoint
// identity or overwrite an existing row. Reserve only eligible rows in file order.
export function compareImport(rows: Candidate[], inventory: Inventory[]) {
  const endpoints = new Set<string>(),
    names = new Set<string>();
  for (const device of inventory) {
    names.add(device.name.trim());
    const host = normalizeHost(device.ipAddress);
    if (host) endpoints.add(endpoint(host, device.sshPort));
  }
  const seen = new Map<string, number>(),
    reserved = new Map<string, number>();
  const eligible: { device: Device; result: ImportRouterResult }[] = [];
  for (const { device, result } of rows) {
    if (!device) continue;
    const key = endpoint(device.ipAddress, device.sshPort);
    if (seen.has(key)) {
      result.status = "duplicate";
      result.error = `Same endpoint as row ${seen.get(key)}.`;
    } else if (endpoints.has(key)) {
      result.status = "existing";
      result.error = "Address and SSH port already in inventory.";
      seen.set(key, result.sourceRow);
    } else if (names.has(device.name) || reserved.has(device.name)) {
      result.status = "name_conflict";
      result.error = names.has(device.name)
        ? "Name already in inventory. Choose a unique name."
        : `Name used by row ${reserved.get(device.name)} on another endpoint.`;
    } else {
      seen.set(key, result.sourceRow);
      reserved.set(device.name, result.sourceRow);
      eligible.push({ device, result });
    }
  }
  return eligible;
}
