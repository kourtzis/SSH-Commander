import type { ImportRoutersRequest } from "@workspace/api-client-react";

export type Field = "name" | "ipAddress" | "sshPort" | "sshUsername" | "sshPassword" | "description";
type Row = ImportRoutersRequest["routers"][number] & { sourceRow: number };
type RecordLine = { sourceRow: number; values: unknown[] };
export type Sheet = { rows: Row[]; mapping: string[] };
export class FileProblem extends Error {}

// Preserve aliases used by the old Devices importer. "hostname" names a
// device; "host" is the address column. Ignore unmapped columns.
const aliases: Record<Field, string[]> = {
  name: ["name", "devicename", "routername", "hostname"],
  ipAddress: ["ip", "ipaddress", "address", "host"],
  sshPort: ["port", "sshport"],
  sshUsername: ["user", "username", "sshusername"],
  sshPassword: ["pass", "password", "sshpassword"],
  description: ["description", "desc", "notes", "note", "comment", "comments"],
};
const columns = new Map(
  (Object.keys(aliases) as Field[]).flatMap((key) => aliases[key].map((alias) => [alias, key] as const)),
);
export const limitMessage = "Use up to 10,000 data rows and 64 columns per file.";

// Parse comma-separated UTF-8 locally. Track the physical starting line of
// each record even across a quoted newline, empty records and CRLF pairs.
function csv(bytes: ArrayBuffer) {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new FileProblem("Save the file as UTF-8 CSV.");
  }
  if (text.includes("\0")) throw new FileProblem("Save the file as UTF-8 CSV.");
  const lines: RecordLine[] = [];
  let line = 1,
    sourceRow = 1,
    quoted = false,
    afterQuote = false,
    value = "",
    values: string[] = [];
  function finishField() {
    if (values.length >= 64) throw new FileProblem(limitMessage);
    values.push(value);
    value = "";
    afterQuote = false;
  }
  function finishLine() {
    if (lines.length >= 10001) throw new FileProblem(limitMessage);
    finishField();
    lines.push({ sourceRow, values });
    values = [];
    sourceRow = line + 1;
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\n" || c === "\r") {
      const crlf = c === "\r" && text[i + 1] === "\n";
      if (quoted) value += crlf ? "\r\n" : c;
      else finishLine();
      if (crlf) i++;
      if (++line > 1048576) throw new FileProblem(limitMessage);
    } else if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') {
        value += '"';
        i++;
      } else {
        quoted = false;
        afterQuote = true;
      }
    } else if (c === ",") finishField();
    else if (afterQuote || (c === '"' && value))
      throw new FileProblem(`Check CSV quoting at row ${sourceRow}.`);
    else if (c === '"') quoted = true;
    else value += c;
  }
  if (quoted) throw new FileProblem(`Unclosed CSV quote at row ${sourceRow}.`);
  if (value || values.length || afterQuote) finishLine();
  return lines;
}

// ExcelJS loads the entire workbook, including unused worksheets. Refuse
// large declared expansions, ZIP64, encrypted and multi-volume archives.
function checkWorkbook(bytes: ArrayBuffer) {
  const view = new DataView(bytes);
  const word = (i: number) => view.getUint16(i, true);
  const size = (i: number) => view.getUint32(i, true);
  const bad = new FileProblem("Choose a readable, unencrypted .xlsx workbook.");
  if (view.byteLength < 22 || size(0) !== 0x04034b50) throw bad;
  let end = view.byteLength - 22;
  while (end >= 0 && end >= view.byteLength - 65557 && size(end) !== 0x06054b50) end--;
  if (
    end < 0 ||
    end < view.byteLength - 65557 ||
    end + 22 + word(end + 20) !== view.byteLength ||
    size(end + 4) !== 0
  )
    throw bad;
  const count = word(end + 10);
  let offset = size(end + 16),
    total = 0;
  if (!count || count > 512 || offset + size(end + 12) !== end) throw bad;
  for (let n = 0; n < count; n++) {
    if (offset + 46 > end || size(offset) !== 0x02014b50 || word(offset + 8) & 1) throw bad;
    total += size(offset + 24);
    if (total > 16 * 1024 * 1024) throw new FileProblem("Use a smaller workbook (up to 16 MiB expanded).");
    offset += 46 + word(offset + 28) + word(offset + 30) + word(offset + 32);
  }
  if (offset !== end) throw bad;
}

async function workbook(bytes: ArrayBuffer) {
  checkWorkbook(bytes);
  const Excel = (await import("exceljs")).default;
  const book = new Excel.Workbook();
  try {
    await book.xlsx.load(bytes);
  } catch {
    throw new FileProblem("Could not read the workbook. Save it again as .xlsx or CSV.");
  }
  const sheet = book.worksheets[0];
  if (!sheet) throw new FileProblem("No worksheet found.");
  if (sheet.rowCount > 10001 || sheet.columnCount > 64) throw new FileProblem(limitMessage);
  const lines: RecordLine[] = [];
  sheet.eachRow((row, sourceRow) => {
    const values = Array.from({ length: row.cellCount }, (_, i) => row.getCell(i + 1).value);
    lines.push({ sourceRow, values });
  });
  return lines;
}

export async function readDeviceFile(file: File): Promise<Sheet> {
  const isCsv = /\.csv$/i.test(file.name);
  if (!isCsv && !/\.xlsx$/i.test(file.name))
    throw new FileProblem("Choose .xlsx or UTF-8 .csv. Convert older .xls files first.");
  if (!file.size || file.size > 2 * 1024 * 1024)
    throw new FileProblem("Choose a nonempty file no larger than 2 MiB.");
  const bytes = await file.arrayBuffer();
  const [header, ...lines] = isCsv ? csv(bytes) : await workbook(bytes);
  if (header?.sourceRow !== 1) throw new FileProblem("Put the column headers in row 1.");
  const fields = new Map<Field, number>();
  header.values.forEach((value, i) => {
    if (typeof value !== "string") return;
    const field = columns.get(value.toLowerCase().replace(/[\s_]/g, ""));
    if (!field) return;
    if (fields.has(field)) throw new FileProblem(`Use only one ${field} column.`);
    fields.set(field, i);
  });
  if (!fields.has("name") || !fields.has("ipAddress"))
    throw new FileProblem("Include name and ipAddress columns in row 1.");
  const rows: Row[] = [];
  for (const { sourceRow, values } of lines) {
    if (!values.some((v) => v != null && (typeof v !== "string" || v.trim()))) continue;
    const item: Row = { sourceRow, name: "", ipAddress: "" };
    if (isCsv && values.length !== header.values.length) {
      // A shifted record could put a secret in a display column.
      item.sourceError = "columns";
    } else
      for (const [field, index] of fields) {
        const value = values[index];
        if (value == null) continue;
        if (typeof value !== "string" && typeof value !== "number") {
          item.sourceError = "cell";
          continue;
        }
        const text = String(value);
        if (field === "sshPassword") {
          if (text.length > 1024 || /[\u0000-\u001f\u007f]/.test(text)) item.sourceError = "password";
          else if (text) item.sshPassword = text;
        } else item[field] = text.trim();
      }
    rows.push(item);
  }
  if (!rows.length) throw new FileProblem("No data rows found after the header.");
  return { rows, mapping: Array.from(fields, ([key, i]) => `${i + 1} → ${key}`) };
}

export function publicRows(rows: Sheet["rows"]) {
  return rows.map(({ sshPassword: _, ...rest }) => rest);
}

export function checkRequest(routers: Sheet["rows"]) {
  if (new TextEncoder().encode(JSON.stringify({ routers })).byteLength > 1024 * 1024)
    throw new FileProblem("This selection exceeds 1 MiB of data. Split the file or select fewer rows.");
}
