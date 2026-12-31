import { afterEach, expect, it, vi } from "vitest";
import { createRoot, type Root } from "react-dom/client";
import { QueryClientProvider, QueryClient } from "@tanstack/react-query";
import { DeviceImportDialog } from "../src/components/fleet/device-import-dialog";
import { readDeviceFile, publicRows, checkRequest } from "../src/lib/device-import-file";
import { csvTemplate, templateColumns, workbookTemplate } from "../src/lib/device-import-template";
import Excel from "exceljs";

const file = (name: string, contents: string | ArrayBuffer) => {
  const bytes = typeof contents === "string" ? new TextEncoder().encode(contents) : new Uint8Array(contents);
  const f = new File([new Uint8Array(bytes)], name);
  // jsdom File does not implement arrayBuffer in every supported version.
  Object.defineProperty(f, "arrayBuffer", {
    value: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  });
  return f;
};
const csv = (contents: string) => file("devices.CSV", contents);
const fixture =
  '\ufeffdevice_name,ip address,port,pass,comment\r\n"Edge, ""A""",TEST.example,, private-fixture ,"two\r\nlines"\r\n\r\nEdge 2,test.example,22,other-fixture,\r\nEdge 3,test.example,2323,,\r\nBad,invalid?,0,,\r\nOriginal,existing.example,22,,\r\nOriginal,unique.example,22,,';

it("keeps physical CSV lines, quoted delimiters, aliases and password whitespace", async () => {
  const { rows } = await readDeviceFile(csv(fixture));
  expect(rows.map((r) => r.sourceRow)).toEqual([2, 5, 6, 7, 8, 9]);
  expect(rows[0]).toMatchObject({
    name: 'Edge, "A"',
    ipAddress: "TEST.example",
    sshPassword: " private-fixture ",
    description: "two\r\nlines",
  });
  expect(rows[2].sshPort).toBe("2323");
  expect(JSON.stringify(publicRows(rows))).not.toContain("fixture");
  const broken = await readDeviceFile(csv("name,host,pass\nWrong,shifted,private,fixture\nOK,example,foo\n"));
  expect(broken.rows[0]).toEqual({ sourceError: "columns", sourceRow: 2, name: "", ipAddress: "" });
  expect(broken.rows[1].sourceRow).toBe(3);
});

it("reads only the first XLSX sheet with original row numbers and no formula evaluation", async () => {
  const book = new Excel.Workbook(),
    sheet = book.addWorksheet("Devices");
  sheet.addRow(["router name", "IP", "ssh port", "ssh_password"]);
  sheet.addRow(["Main", "192.0.2.1", 22, "private-fixture"]);
  sheet.getRow(5).values = ["Repeat", "192.0.2.1", 22];
  sheet.getRow(6).values = ["Other", "192.0.2.1", 2222];
  sheet.getRow(8).values = ["Bad", "192.0.2.2", { formula: "1+2", result: 3 }];
  book.addWorksheet("Other").addRow(["Not", "Devices"]);
  const { rows } = await readDeviceFile(file("sample.xlsx", await book.xlsx.writeBuffer()));
  expect(rows.map((r) => r.sourceRow)).toEqual([2, 5, 6, 8]);
  expect(rows.map((r) => r.sshPort)).toEqual(["22", "22", "2222", undefined]);
  expect(rows[3].sourceError).toBe("cell");
  expect(JSON.stringify(publicRows(rows))).not.toContain("private-fixture");
});

it("rejects bad formats, ambiguous headers, oversized inputs, and invalid quoting", async () => {
  for (const f of [
    file("bad.xls", "name,ip\nX,foo"),
    file("fake.xlsx", "not a workbook.........."),
    csv(""),
    csv("name,address\n"),
    csv("name,missing\nx,y"),
    csv("name,ip,address\nx,y,z"),
    csv('name,ip\n"not closed,host'),
    csv("name,ip\nx,\0"),
    csv("x".repeat(2097153)),
    csv("name,ip\n" + "X,host\n".repeat(10001)),
    csv("name,ip" + ",x".repeat(63) + "\nx,y\n"),
  ])
    await expect(readDeviceFile(f)).rejects.toThrow();
  expect(() =>
    checkRequest([{ sourceRow: 2, name: "x", ipAddress: "h", description: "é".repeat(524288) }]),
  ).toThrow(/1 MiB/);
});

const contents = (f: Blob) =>
  new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(f);
  });
const load = async (f: Blob) => {
  const book = new Excel.Workbook();
  await book.xlsx.load(await contents(f));
  return book;
};
// Values a spreadsheet would change if the cells were not text.
const literal = ["007", "2001:db8::1", "0022", "+1e5", " =1+2 ", "1/2"];
const mapping = ["name", "ipAddress", "sshPort", "sshUsername", "sshPassword", "description"].map(
  (field, i) => `${i + 1} → ${field}`,
);
const roundTrip = {
  mapping,
  rows: [
    {
      sourceRow: 2,
      name: "007",
      ipAddress: "2001:db8::1",
      sshPort: "0022",
      sshUsername: "+1e5",
      sshPassword: " =1+2 ",
      description: "1/2",
    },
  ],
};

it("CSV template is only a header, and a filled row survives the real parser", async () => {
  const blank = csvTemplate();
  expect(blank.name).toBe("ssh-commander-devices.csv");
  const bytes = await contents(blank);
  expect([...new Uint8Array(bytes).slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
  const text = new TextDecoder().decode(bytes);
  expect(text).toBe("name,ipAddress,sshPort,sshUsername,sshPassword,description\r\n");
  await expect(readDeviceFile(file(blank.name, bytes))).rejects.toThrow("No data rows found");
  expect(await readDeviceFile(file(blank.name, `\ufeff${text}${literal.join(",")}\r\n`))).toEqual(roundTrip);
});

it("XLSX template has empty text cells, and a filled row survives the real parser", async () => {
  const blank = await workbookTemplate();
  expect(blank.name).toBe("ssh-commander-devices.xlsx");
  await expect(readDeviceFile(file(blank.name, await contents(blank)))).rejects.toThrow("No data rows found");

  const book = await load(blank);
  const [sheet, guide] = book.worksheets;
  expect([sheet.name, guide.name]).toEqual(["Devices", "Guide"]);
  expect(sheet.rowCount).toBe(1);
  // From the first input row to the last one the importer accepts.
  for (const row of [2, 5000, 10001])
    for (let column = 1; column <= literal.length; column++)
      expect(sheet.getCell(row, column).numFmt).toBe("@");
  const help = guide.getSheetValues().flat().join(" ");
  for (const limit of ["2 MiB", "10,000 data rows", "64 columns"]) expect(help).toContain(limit);
  expect(help).not.toMatch(/\d+\.\d+\.\d+|example/i);

  const filled = await load(blank);
  filled.worksheets[0].getRow(2).values = literal;
  expect(await readDeviceFile(file(blank.name, await filled.xlsx.writeBuffer()))).toEqual(roundTrip);
});

let root: Root | undefined;
afterEach(() => {
  root?.unmount();
  root = undefined;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});
const wait = (test: () => void) => vi.waitFor(test, { interval: 20, timeout: 3000 });
const button = (text: string) =>
  Array.from(document.querySelectorAll("button")).find((b) => b.textContent?.trim() === text)!;
const row = (n: number) => document.querySelector<HTMLInputElement>(`[aria-label="Select row ${n}"]`)!;
const open = async () => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  root.render(
    <QueryClientProvider client={new QueryClient()}>
      <DeviceImportDialog onClose={() => {}} />
    </QueryClientProvider>,
  );
  await wait(() => expect(button("Choose spreadsheet")).toBeTruthy());
};
const upload = async () => {
  await open();
  const input = document.querySelector<HTMLInputElement>("input[type=file]")!;
  Object.defineProperty(input, "files", { value: [csv(fixture.replace("two\r\nlines", "single line"))] });
  input.dispatchEvent(new Event("change", { bubbles: true }));
};
const statuses = ["new", "duplicate", "new", "invalid", "existing", "name_conflict"];
function response(routers: { sourceRow: number }[], preview: boolean) {
  return Response.json({
    total: routers.length,
    created: 0,
    failed: preview ? 1 : 0,
    skipped: preview ? 3 : 1,
    results: routers.map(({ sourceRow }, index) => ({
      sourceRow,
      index,
      status: preview ? statuses[index] : "existing",
      error: preview
        ? index === 1
          ? "Same endpoint as row 2."
          : undefined
        : "Address and SSH port already in inventory.",
    })),
  });
}
it("previews without passwords, filters, selects only new rows and shows a last-second conflict using original numbers", async () => {
  const requests: { sourceRow: number; sshPassword?: string }[][] = [];
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) => {
    const { routers } = JSON.parse(String(options.body));
    requests.push(routers);
    return response(routers, String(path).endsWith("/import-preview"));
  });
  await upload();
  await wait(() => expect(button("Import 2 devices")).toBeTruthy());
  expect(JSON.stringify(requests)).not.toContain("sshPassword");
  expect(document.body.textContent).not.toContain("private-fixture");
  for (const n of [4, 6, 7, 8]) expect(row(n).disabled).toBe(true);
  button("Repeated 1").click();
  await wait(() => expect(row(2)).toBeNull());
  expect(document.body.textContent).toContain("Same endpoint as row 2.");
  button("New 2").click();
  await wait(() => expect(row(2)?.checked).toBe(true));
  button("Clear selection").click();
  await wait(() => expect(button("Import 0 devices").disabled).toBe(true));
  button("Select all new").click();
  await wait(() => expect(row(5).checked).toBe(true));
  row(5).click();
  await wait(() => expect(button("Import 1 device")).toBeTruthy());
  const confirm = button("Import 1 device");
  confirm.click();
  confirm.click();
  await wait(() => expect(document.body.textContent).toContain("0 created · 1 skipped"));
  expect(requests).toHaveLength(2);
  expect(requests[1]).toHaveLength(1);
  expect(requests[1][0]).toMatchObject({ sourceRow: 2, sshPassword: " private-fixture " });
  expect(document.body.textContent).toContain("Row 2");
  expect(document.body.textContent).not.toMatch(/Row 5|fixture/);
  expect(document.body.textContent).toContain("Address and SSH port already in inventory.");
});

it("requires a new comparison after ambiguous failure and never renders transport details", async () => {
  vi.stubGlobal("fetch", async (path: string, options: RequestInit) =>
    String(path).endsWith("/import-preview")
      ? response(JSON.parse(String(options.body)).routers, true)
      : Response.json({ error: "private-fixture SQL error" }, { status: 503 }),
  );
  await upload();
  await wait(() => expect(button("Import 2 devices")).toBeTruthy());
  button("Import 2 devices").click();
  await wait(() =>
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Import not confirmed"),
  );
  expect(document.body.textContent).not.toMatch(/SQL|fixture|Import 2 devices/);
  expect(button("Choose spreadsheet")).toBeTruthy();
});

it("marks required columns, shows limits and downloads templates without any request", async () => {
  const request = vi.fn(async () => Response.json({}));
  vi.stubGlobal("fetch", request);
  const xhr = vi.spyOn(XMLHttpRequest.prototype, "open");
  const beacon = vi.fn();
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  const create = vi.fn((_file: Blob) => "blob:template");
  Object.defineProperty(URL, "createObjectURL", { value: create, configurable: true });
  Object.defineProperty(URL, "revokeObjectURL", { value: vi.fn(), configurable: true });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  await open();

  const marked = [...document.querySelectorAll('[aria-label="Template columns"] li')].map((item) => [
    item.querySelector("code")!.textContent,
    /Required/.test(item.textContent!),
  ]);
  expect(marked).toEqual(templateColumns.map(({ field }) => [field, field === "name" || field === "ipAddress"]));
  expect(document.body.textContent).toContain("2 MiB max");
  expect(document.body.textContent).toContain("Up to 10,000 data rows and 64 columns");
  expect(create).not.toHaveBeenCalled();

  for (const [i, type] of ["XLSX", "CSV"].entries()) {
    button(`${type} template`).focus();
    button(`${type} template`).click();
    await wait(() => expect(document.querySelector('[role="status"]')?.textContent).toContain(`${type} template ready`));
    const name = `ssh-commander-devices.${type.toLowerCase()}`;
    expect(click.mock.instances[i].download).toBe(name);
    expect(document.activeElement).toBe(button(`${type} template`));
    // What was handed to the browser is the blank file: nothing in it to import.
    await expect(readDeviceFile(file(name, await contents(create.mock.calls[i][0])))).rejects.toThrow(
      "No data rows found",
    );
  }
  expect(create).toHaveBeenCalledTimes(2);
  expect(request).not.toHaveBeenCalled();
  expect(xhr).not.toHaveBeenCalled();
  expect(beacon).not.toHaveBeenCalled();
  expect(button("Choose spreadsheet").disabled).toBe(false);
  click.mockRestore();
  xhr.mockRestore();
});

it("does not start a download after the dialog has closed", async () => {
  const create = vi.fn((_file: Blob) => "blob:template");
  Object.defineProperty(URL, "createObjectURL", { value: create, configurable: true });
  await open();
  button("XLSX template").click();
  root!.unmount();
  root = undefined;
  // Another complete build gives the abandoned one time to finish.
  await workbookTemplate();
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(create).not.toHaveBeenCalled();
});
