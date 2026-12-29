import { useState } from "react";
import { Link } from "wouter";
import type { ChangeSummary } from "@workspace/api-client-react";
import { Button } from "@/components/ui/button";
import { panel, muted, Status } from "./shared";
export function ChangeList({
  rows,
  calendar,
  focus,
}: {
  rows: ChangeSummary[];
  calendar: boolean;
  focus?: number;
}) {
  const selected = rows.find((c) => c.id === focus);
  const initial = selected ? new Date(selected.due) : new Date();
  const [month, set] = useState(initial),
    [day, pick] = useState(selected ? initial.getDate() : 0);
  const start = new Date(month.getFullYear(), month.getMonth(), 1);
  const days = new Date(start.getFullYear(), start.getMonth() + 1, 0).getDate();
  const byDay = (d: number) =>
    rows.filter((c) => {
      const date = new Date(c.due);
      return (
        date.getMonth() === start.getMonth() &&
        date.getFullYear() === start.getFullYear() &&
        (!d || date.getDate() === d)
      );
    });
  const move = (delta: number) => {
    set(new Date(start.getFullYear(), start.getMonth() + delta, 1));
    pick(0);
  };
  const visible = calendar ? byDay(day) : rows;
  return (
    <section className={panel}>
      {calendar && (
        <>
          <div className="flex items-center justify-between gap-2">
            <Button variant="outline" onClick={() => move(-1)} aria-label="Previous month">
              ←
            </Button>
            <h2 className="font-semibold">
              {start.toLocaleDateString(undefined, { month: "long", year: "numeric" })}
            </h2>
            <Button variant="outline" onClick={() => move(1)} aria-label="Next month">
              →
            </Button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-sm text-center">
            {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((k) => (
              <span key={k}>{k}</span>
            ))}
            {Array.from({ length: days }, (_, i) => {
              const n = byDay(i + 1).length;
              return (
                <button
                  key={i}
                  onClick={() => pick(day === i + 1 ? 0 : i + 1)}
                  style={i === 0 ? { gridColumnStart: start.getDay() + 1 } : undefined}
                  aria-label={`Day ${i + 1}, ${n} changes`}
                  aria-pressed={day === i + 1}
                  className={`min-h-12 rounded-md border aria-pressed:ring-2 ring-primary ${n ? "bg-primary/15 font-bold" : ""}`}
                >
                  {i + 1}
                  {n > 0 && <span className="block text-xs">{n}</span>}
                </button>
              );
            })}
          </div>
          <p className={muted}>Planned starts in local time. Select a day again to see the full month.</p>
        </>
      )}
      {!visible.length && <p className={muted}>No changes in this view.</p>}
      {visible.map((c) => (
        <Link
          key={c.id}
          href={`/changes/${c.id}`}
          className={
            "flex flex-wrap gap-2 justify-between items-center border-t pt-3 hover:text-primary " +
            (c.id === focus ? "border-l-2 border-primary bg-primary/5 p-3" : "")
          }
        >
          <div>
            <p className="font-semibold">
              #{c.id} · {c.title} v{c.version}
            </p>
            <p className={muted}>
              {new Date(c.due).toLocaleString()} · {c.ids.length} devices{" "}
              {c.sourceId ? ` · Recovery of #${c.sourceId}` : ""}
            </p>
          </div>
          <Status state={c.paused ? "paused" : c.state} />
        </Link>
      ))}
    </section>
  );
}
