import { LineChart, Line, Tooltip, ResponsiveContainer, XAxis, YAxis, CartesianGrid, Legend } from "recharts";
import type { FleetDay } from "@workspace/api-client-react";
import { Card } from "@/components/ui/card";

const rate = (good: number, total: number) => (total ? Math.round((1000 * good) / total) / 10 : null);
export function Trends({ days }: { days: FleetDay[] }) {
  const rows = days.map((d) => ({
    ...d,
    availability: rate(d.reachable, d.checks),
    success: rate(d.successful, d.finished),
  }));
  const totals = days.reduce(
    (a, d) => ({
      reachable: a.reachable + d.reachable,
      checks: a.checks + d.checks,
      successful: a.successful + d.successful,
      finished: a.finished + d.finished,
    }),
    { reachable: 0, checks: 0, successful: 0, finished: 0 },
  );
  return (
    <Card className="glass-panel p-5 min-w-0 space-y-3">
      <h2 className="text-lg font-semibold">Availability and job success</h2>
      {!totals.checks && !totals.finished ? (
        <p className="text-muted-foreground text-sm">
          No reachability checks or finished jobs in this period.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {totals.checks
              ? `${rate(totals.reachable, totals.checks)}% of ${totals.checks} checks reachable`
              : "No device checks"}{" "}
            ·{" "}
            {totals.finished
              ? `${rate(totals.successful, totals.finished)}% of ${totals.finished} jobs successful`
              : "No finished jobs"}
          </p>
          <div className="h-56" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={rows} margin={{ right: 14, left: 0, top: 8, bottom: 0 }}>
                <CartesianGrid vertical={false} stroke="currentColor" opacity={0.1} />
                <XAxis
                  dataKey="day"
                  tickFormatter={(s: string) => s.slice(5)}
                  fontSize={11}
                  stroke="currentColor"
                />
                <YAxis domain={[0, 100]} unit="%" width={45} fontSize={11} stroke="currentColor" />
                <Tooltip
                  contentStyle={{ background: "hsl(var(--card))", borderColor: "hsl(var(--border))" }}
                  formatter={(value: number) => `${value}%`}
                />
                <Legend />
                <Line
                  dataKey="availability"
                  name="Availability"
                  stroke="#61A9BD"
                  strokeWidth={2}
                  dot={{ r: 2 }}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="success"
                  name="Job success"
                  stroke="#CED14E"
                  strokeWidth={2}
                  dot={{ r: 2 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
          <details>
            <summary className="cursor-pointer text-sm">Daily results (UTC)</summary>
            <table className="w-full text-left text-sm">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Reachable</th>
                  <th>Success</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((d) => (
                  <tr key={d.day}>
                    <td>{d.day}</td>
                    <td>{d.checks ? `${d.reachable}/${d.checks}` : "—"}</td>
                    <td>{d.finished ? `${d.successful}/${d.finished}` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
          <p className="text-xs text-muted-foreground">
            Gaps mean no observations. Job success excludes cancelled runs and counts partial failures as
            unsuccessful.
          </p>
        </>
      )}
    </Card>
  );
}
