import { limitMessage, type Field } from "./device-import-file";

// Exact headers, in template order. The type keeps this list in step with every
// field the importer reads. No sample values: anything in a row could be imported.
const columns: Record<Field, { required?: true; hint: string; width: number }> = {
  name: { required: true, hint: "Unique, up to 128 characters", width: 28 },
  ipAddress: { required: true, hint: "IP address or hostname, without a port", width: 28 },
  sshPort: { hint: "22 if blank", width: 12 },
  sshUsername: { hint: "admin if blank", width: 20 },
  sshPassword: { hint: "Up to 1,024 characters, spaces are kept", width: 24 },
  description: { hint: "One line, up to 1,000 characters", width: 44 },
};
export const templateColumns = (Object.keys(columns) as Field[]).map((field) => ({
  field,
  ...columns[field],
}));

const fileName = "ssh-commander-devices";

// The byte order mark lets spreadsheet apps recognize UTF-8. The importer skips it.
export function csvTemplate() {
  const header = templateColumns.map((column) => column.field).join(",");
  return new File([`\ufeff${header}\r\n`], `${fileName}.csv`, { type: "text/csv;charset=utf-8" });
}

export async function workbookTemplate() {
  const Excel = (await import("exceljs")).default;
  const book = new Excel.Workbook();
  const sheet = book.addWorksheet("Devices", { views: [{ state: "frozen", ySplit: 1 }] });
  // Text format on whole columns covers every row without creating any, so the
  // row count stays at one and typed zeroes, symbols and long numbers are kept.
  sheet.columns = templateColumns.map(({ field, width }) => ({
    header: field,
    width,
    style: { numFmt: "@" },
  }));
  templateColumns.forEach(({ required }, i) => {
    const cell = sheet.getCell(1, i + 1);
    cell.font = { bold: true, color: { argb: required ? "FFFFFFFF" : "FF134E4A" } };
    cell.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: required ? "FF0F766E" : "FFCCFBF1" },
    };
  });

  // The importer reads only the first sheet, so instructions belong on the second.
  const guide = book.addWorksheet("Guide");
  guide.columns = [{ width: 18 }, { width: 12 }, { width: 44 }];
  guide.addRow(["Column", "Needed", "What to enter"]).font = { bold: true };
  for (const { field, required, hint } of templateColumns)
    guide.addRow([field, required ? "Required" : "Optional", hint]);
  guide.addRow([]);
  for (const line of [
    "Fill in the Devices sheet from row 2. Keep it first and leave its headers in row 1.",
    "Type plain values, not formulas or links. When pasting, paste values only.",
    `Keep the file to 2 MiB or less. ${limitMessage}`,
    "Split the file if the importer says a selection holds more than 1 MiB of data.",
    "Keep the file private if you add passwords.",
  ])
    guide.addRow([line]);

  return new File([await book.xlsx.writeBuffer()], `${fileName}.xlsx`, {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}
