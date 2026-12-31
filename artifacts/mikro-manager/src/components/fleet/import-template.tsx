import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { csvTemplate, templateColumns, workbookTemplate } from "@/lib/device-import-template";

const formats = [
  { label: "XLSX", make: workbookTemplate },
  { label: "CSV", make: csvTemplate },
];

function save(file: File) {
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  try {
    link.click();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

// Files are made in this tab. Nothing is requested from or sent to the API.
export function ImportTemplate({ disabled }: { disabled: boolean }) {
  const [message, setMessage] = useState("");
  const making = useRef(false);
  const shown = useRef(false);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  async function download({ label, make }: (typeof formats)[number]) {
    // Leave the buttons enabled so keyboard focus stays on the one just used.
    if (making.current) return;
    making.current = true;
    setMessage(`Preparing the ${label} template…`);
    try {
      const file = await make();
      // Closing the dialog or moving on to a review cancels a slow download.
      if (!shown.current) return;
      save(file);
      setMessage(`${label} template ready: ${file.name}. No devices were added.`);
    } catch {
      setMessage(`Could not make the ${label} template. Reload the page and try again.`);
    } finally {
      making.current = false;
    }
  }

  return (
    <section aria-labelledby="import-template" className="space-y-3 text-sm">
      <div>
        <h3 id="import-template" className="font-medium">
          Start with a blank template
        </h3>
        <p className="text-muted-foreground">
          Use XLSX in a spreadsheet app to keep leading zeros and symbols as typed. CSV suits text editors
          and scripts.
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {formats.map((format) => (
          <Button
            key={format.label}
            variant="outline"
            disabled={disabled}
            onClick={() => void download(format)}
          >
            <Download aria-hidden="true" /> {format.label} template
          </Button>
        ))}
      </div>
      <p role="status" className="text-xs [overflow-wrap:anywhere]">
        {message}
      </p>
      <ul aria-label="Template columns" className="divide-y rounded-xl border">
        {templateColumns.map(({ field, required, hint }) => (
          <li key={field} className="flex flex-wrap items-baseline gap-x-3 px-3 py-1.5">
            <code className="w-24">{field}</code>
            <span className={`w-16 ${required ? "font-medium" : "text-muted-foreground"}`}>
              {required ? "Required" : "Optional"}
            </span>
            <span className="text-xs text-muted-foreground">{hint}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
