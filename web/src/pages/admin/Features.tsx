import { useCallback } from "react";
import { Plot } from "../../components/Plot";
import { Empty, Explain, TableWrap } from "../../components/ui";
import { APanel, Loading, ago, num, Sparkline, useAdmin, type Colors, type FeaturesData } from "./shared";

const SOURCE_NAMES: Record<string, string> = { web: "Form", bot: "Telegram bot", import: "Sheet import", watch: "Watch file" };

export function Features({ days }: { days: number }) {
  const { data: f, isLoading, error } = useAdmin<FeaturesData>("features", days);

  const sources = useCallback((c: Colors) => {
    // Color follows the source, not its rank: the form is always blue, the bot orange, everything else gray.
    const colors: Record<string, string> = { web: c.s1, bot: c.s2 };
    const order = (n: string) => (n === "web" ? 0 : n === "bot" ? 1 : 2);
    return {
      data: [...f!.sessionSources].sort((a, b) => order(a.name) - order(b.name)).map((s) => ({
        x: f!.weeks, y: s.weekly, name: SOURCE_NAMES[s.name] ?? s.name, type: "bar" as const,
        marker: { color: colors[s.name] ?? c.prior, line: { color: c.card, width: 1 } },
        hovertemplate: `%{y} via ${SOURCE_NAMES[s.name] ?? s.name}<extra></extra>`,
      })),
      layout: { barmode: "stack" as const, margin: { l: 32, r: 8, t: 8, b: 32 }, hovermode: "x unified" as const,
        legend: { orientation: "h" as const, x: 0, y: 1.14 }, yaxis: { tickformat: "d" }, xaxis: { type: "date" as const, title: { text: "Week" } } },
    };
  }, [f]);

  if (isLoading) return <Loading />;
  if (error || !f) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;
  const maxViews = Math.max(1, ...f.features.map((x) => x.views));
  const maxCount = Math.max(1, ...f.actions.map((x) => x.count));
  return (
    <>
      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <APanel title="Pages and tools" aside="signed-in accounts" bodyClass="p-0">
          <TableWrap>
            <table className="data w-full text-[13px]">
              <thead><tr><th>Page</th><th className="text-right">Views</th><th className="text-right">Accounts</th><th>Per week</th><th>Last</th></tr></thead>
              <tbody>
                {f.features.map((x) => (
                  <tr key={x.name}>
                    <td>
                      <div className="font-medium">{x.name}</div>
                      <div className="mt-1 h-1 rounded-full bg-[var(--grid)]"><div className="h-1 rounded-full bg-[var(--series-1)]" style={{ width: `${(100 * x.views) / maxViews}%` }} /></div>
                      {x.area !== "App" && <div className="text-xs text-ink-3">{x.area}</div>}
                    </td>
                    <td className="text-right tabular-nums">{num(x.views)}</td>
                    <td className="text-right tabular-nums">{num(x.users)}</td>
                    <td><Sparkline values={x.weekly} /></td>
                    <td className="whitespace-nowrap text-xs text-ink-3">{ago(x.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          {!f.features.length && <div className="p-4"><Empty>No page views from accounts yet</Empty></div>}
        </APanel>

        <APanel title="What people do" aside="successful changes" bodyClass="p-0">
          <TableWrap>
            <table className="data w-full text-[13px]">
              <thead><tr><th>Action</th><th className="text-right">Times</th><th className="text-right">Accounts</th><th>Per week</th><th>Last</th></tr></thead>
              <tbody>
                {f.actions.map((x) => (
                  <tr key={x.route}>
                    <td>
                      <div className="font-medium" title={x.route}>{x.name}</div>
                      <div className="mt-1 h-1 rounded-full bg-[var(--grid)]"><div className="h-1 rounded-full bg-[var(--series-1)]" style={{ width: `${(100 * x.count) / maxCount}%` }} /></div>
                      {x.coach > 0 && <div className="text-xs text-ink-3">{x.coach}× on an athlete's data</div>}
                    </td>
                    <td className="text-right tabular-nums">{num(x.count)}</td>
                    <td className="text-right tabular-nums">{num(x.users)}</td>
                    <td><Sparkline values={x.weekly} /></td>
                    <td className="whitespace-nowrap text-xs text-ink-3">{ago(x.last)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          {!f.actions.length && <div className="p-4"><Empty>Nothing yet</Empty></div>}
        </APanel>
      </div>

      <APanel title="How sessions arrive" aside={`per week, ${f.sessionSources.reduce((a, s) => a + s.total, 0)} in this period`}>
        {f.sessionSources.length ? <Plot build={sources} height={240} label="Logged sessions per week by source" /> : <Empty>No sessions in this period</Empty>}
        <Explain className="mt-2" title="Where these numbers come from">
          <p>Pages: the page views of signed-in accounts (coach views of an athlete count under "Coach view"). Actions: every change that
            went through (failed attempts don't count), named after the API call. Sessions come from the sessions table itself, so the
            Telegram bot and imports show up too.</p>
          <p>Nothing here includes values: no lactate, paces or notes, only that something was used.</p>
        </Explain>
      </APanel>
    </>
  );
}
