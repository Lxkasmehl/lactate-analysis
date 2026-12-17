import { useCallback } from "react";
import { Plot } from "../../components/Plot";
import { Empty, Stat, TableWrap } from "../../components/ui";
import { APanel, Loading, Badge, ago, dateTime, duration, num, useAdmin, type Colors, type SystemData } from "./shared";

export function SystemTab({ days }: { days: number }) {
  const { data: s, isLoading, error } = useAdmin<SystemData>("system", days);

  const fits = useCallback((c: Colors) => {
    const warn = getComputedStyle(document.documentElement).getPropertyValue("--warn").trim();
    const bar = (key: "done" | "reused" | "failed", name: string, color: string) => ({
      x: s!.daily.map((d) => d.date), y: s!.daily.map((d) => d[key]), name, type: "bar" as const,
      marker: { color, line: { color: c.card, width: 1 } }, hovertemplate: `%{y} ${name.toLowerCase()}<extra></extra>`,
    });
    return {
      data: [bar("done", "Fitted", c.s1), bar("reused", "Reused (no change)", c.prior), bar("failed", "Failed", warn)],
      layout: { barmode: "stack" as const, margin: { l: 32, r: 8, t: 8, b: 32 }, hovermode: "x unified" as const,
        legend: { orientation: "h" as const, x: 0, y: 1.14 }, yaxis: { tickformat: "d" } },
    };
  }, [s]);
  const times = useCallback((c: Colors) => ({
    data: [{ x: s!.durations.map((d) => d.at), y: s!.durations.map((d) => d.seconds / 60), type: "scatter" as const, mode: "markers" as const,
      marker: { size: 8, color: c.s1, line: { color: c.card, width: 2 } }, hovertemplate: "%{x|%d %b %H:%M}: %{y:.1f} min<extra></extra>" }],
    layout: { margin: { l: 40, r: 8, t: 8, b: 32 }, showlegend: false, yaxis: { rangemode: "tozero" as const, title: { text: "Minutes" } } },
  }), [s]);

  if (isLoading) return <Loading />;
  if (error || !s) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;
  const workerQuiet = s.queue.some((q) => q.status === "running" && q.heartbeat && Date.now() - new Date(q.heartbeat).getTime() > 5 * 60_000);
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-6 rounded-lg border border-line bg-card p-4 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Fits" value={num(s.fit.count)} sub={`in ${s.days} days`} />
        <Stat label="Typical fit" value={duration(s.fit.median)} sub={`slowest 10%: ${duration(s.fit.p90)}`} />
        <Stat label="Typical wait" value={duration(s.fit.waitMedian)} sub="before a fit starts" />
        <Stat label="Queue now" value={num(s.queue.length)} sub={workerQuiet ? <Badge tone="warn">worker silent</Badge> : `last heartbeat ${ago(s.lastHeartbeat)}`} />
        <Stat label="Last fit" value={ago(s.lastFit)} />
        <Stat label="Watch data" value={s.watchSync ?? "–"} sub="latest day from Garmin" />
        <Stat label="Feedback unsent" value={num(s.feedbackUnsent)} sub={<>not on the board yet{s.geoDatabase ? "" : <> · <Badge tone="warn">no location database</Badge></>}</>} />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <APanel title="Fits per day"><Plot build={fits} height={240} label="Model fits per day: fitted, reused, failed" /></APanel>
        <APanel title="How long a fit takes" aside="real fits only">
          {s.durations.length ? <Plot build={times} height={240} label="Duration of each model fit" /> : <Empty>No fits in this period</Empty>}
        </APanel>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <APanel title="Queue" bodyClass="p-0">
          {s.queue.length ? (
            <TableWrap>
              <table className="data w-full text-[13px]">
                <thead><tr><th>Athlete</th><th>Status</th><th>Queued</th><th>Heartbeat</th></tr></thead>
                <tbody>{s.queue.map((q, i) => (
                  <tr key={i}><td>{q.athlete}</td><td><Badge tone={q.status === "running" ? "accent" : "muted"}>{q.status}</Badge></td>
                    <td className="tabular-nums">{dateTime(q.created)}</td><td>{ago(q.heartbeat)}</td></tr>
                ))}</tbody>
              </table>
            </TableWrap>
          ) : <div className="p-4 text-[13px] text-ink-3">Empty, nothing waiting.</div>}
        </APanel>
        <APanel title="Latest failures" bodyClass="p-0">
          {s.failures.length ? (
            <ul className="divide-y divide-[var(--border)] text-[13px]">
              {s.failures.map((f, i) => (
                <li key={i} className="px-4 py-2"><div className="text-xs text-ink-3">{f.athlete} · {dateTime(f.at)}</div><div className="font-mono text-xs break-words">{f.error}</div></li>
              ))}
            </ul>
          ) : <div className="p-4 text-[13px] text-ink-3">No failed fits.</div>}
        </APanel>
      </div>

      <APanel title="Rows per table">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px] sm:grid-cols-3 lg:grid-cols-5">
          {Object.entries(s.tables).map(([k, v]) => (
            <div key={k} className="flex justify-between gap-2"><dt className="font-mono text-xs text-ink-2">{k}</dt><dd className="tabular-nums">{num(v)}</dd></div>
          ))}
        </dl>
      </APanel>
    </>
  );
}
