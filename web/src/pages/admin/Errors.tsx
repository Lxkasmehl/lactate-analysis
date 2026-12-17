import { useCallback } from "react";
import { Plot } from "../../components/Plot";
import { Empty, Explain, TableWrap } from "../../components/ui";
import { APanel, Loading, ago, num, useAdmin, type Colors, type ErrorGroup, type ErrorsData } from "./shared";

export function Errors({ days }: { days: number }) {
  const { data: d, isLoading, error } = useAdmin<ErrorsData>("errors", days);

  const errorsPerDay = useCallback((c: Colors) => ({
    data: [
      { x: d!.daily.map((r) => r.date), y: d!.daily.map((r) => r.browser), name: "In the browser", type: "bar" as const,
        marker: { color: c.s1, line: { color: c.card, width: 1 } }, hovertemplate: "%{y} in the browser<extra></extra>" },
      { x: d!.daily.map((r) => r.date), y: d!.daily.map((r) => r.server), name: "On the server", type: "bar" as const,
        marker: { color: c.s2, line: { color: c.card, width: 1 } }, hovertemplate: "%{y} on the server<extra></extra>" },
    ],
    layout: { barmode: "stack" as const, margin: { l: 32, r: 8, t: 8, b: 32 }, hovermode: "x unified" as const,
      legend: { orientation: "h" as const, x: 0, y: 1.14 },
      yaxis: { tickformat: "d", rangemode: "tozero" as const, dtick: Math.max(...d!.daily.map((r) => r.browser + r.server)) < 6 ? 1 : undefined } },
  }), [d]);
  const speed = useCallback((c: Colors) => ({
    data: [{ x: d!.requests.map((r) => r.date), y: d!.requests.map((r) => r.avgMs), type: "scatter" as const, mode: "lines+markers" as const,
      line: { color: c.s1, width: 2 }, marker: { size: 6, color: c.s1 }, connectgaps: false,
      customdata: d!.requests.map((r) => r.requests), hovertemplate: "%{y:.0f} ms on average, %{customdata} requests<extra></extra>" }],
    layout: { margin: { l: 40, r: 8, t: 8, b: 32 }, showlegend: false, yaxis: { rangemode: "tozero" as const, title: { text: "ms per request" } } },
  }), [d]);

  if (isLoading) return <Loading />;
  if (error || !d) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;
  const anyErrors = d.daily.some((r) => r.browser || r.server);
  return (
    <>
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <APanel title="Errors per day">
          {anyErrors ? <Plot build={errorsPerDay} height={220} label="Errors per day in the browser and on the server" /> : <Empty>No errors in this period</Empty>}
        </APanel>
        <APanel title="How fast the API answers" aside="average per day">
          {d.requests.some((r) => r.requests) ? <Plot build={speed} height={220} label="Average API response time per day" /> : <Empty>No requests counted yet</Empty>}
        </APanel>
      </div>
      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <ErrorList title="In the browser" groups={d.browser} />
        <ErrorList title="On the server (500)" groups={d.server} />
      </div>
      <APanel title="API calls" aside="slow = a second or more" bodyClass="p-0">
        <TableWrap>
          <table className="data w-full text-[13px]">
            <thead><tr><th>Call</th><th className="text-right">Requests</th><th className="text-right">Avg</th><th className="text-right">Max</th>
              <th className="text-right">Slow</th><th className="text-right">Refused (4xx)</th><th className="text-right">Failed (5xx)</th></tr></thead>
            <tbody>
              {d.routes.map((r) => (
                <tr key={r.name}>
                  <td><div className="font-medium">{r.label !== r.name ? r.label : ""}</div><div className="font-mono text-[11.5px] text-ink-3">{r.name}</div></td>
                  <td className="text-right tabular-nums">{num(r.count)}</td>
                  <td className="text-right tabular-nums">{Math.round(r.avgMs)} ms</td>
                  <td className="text-right tabular-nums">{Math.round(r.maxMs)} ms</td>
                  <td className="text-right tabular-nums">{r.slow || "–"}</td>
                  <td className="text-right tabular-nums">{r.clientErrors || "–"}</td>
                  <td className={`text-right tabular-nums ${r.serverErrors ? "font-semibold text-warn" : ""}`}>{r.serverErrors || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        {!d.routes.length && <div className="p-4"><Empty>No requests counted yet</Empty></div>}
        <Explain className="px-4 py-3" title="What counts as refused">
          <p>4xx are mostly expected: wrong password, a session that doesn't exist, not signed in. Many of them on one call can
            still mean something in the app sends wrong requests. 5xx are real failures on the server.</p>
        </Explain>
      </APanel>
    </>
  );
}

function ErrorList({ title, groups }: { title: string; groups: ErrorGroup[] }) {
  return (
    <APanel title={title} bodyClass="p-0">
      {groups.length ? (
        <ul className="divide-y divide-[var(--border)] text-[13px]">
          {groups.map((g) => (
            <li key={g.name} className="px-4 py-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="break-words font-mono text-xs">{g.name}</span>
                <span className="shrink-0 tabular-nums"><strong>{g.count}×</strong> <span className="text-xs text-ink-3">{g.accounts} accounts</span></span>
              </div>
              <div className="text-xs text-ink-3">{g.pages.map((p) => p.name).join(", ")} · {g.browsers.map((b) => b.name).join(", ")} · last {ago(g.last)}</div>
            </li>
          ))}
        </ul>
      ) : <div className="p-4 text-[13px] text-ink-3">None.</div>}
    </APanel>
  );
}
