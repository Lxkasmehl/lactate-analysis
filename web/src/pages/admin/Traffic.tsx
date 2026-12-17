import { useCallback, useState } from "react";
import { Plot } from "../../components/Plot";
import { Check, Empty, Stat, TableWrap } from "../../components/ui";
import { APanel, BarList, Loading, num, useAdmin, type Colors, type GeoData, type TrafficData } from "./shared";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function Traffic({ days }: { days: number }) {
  const [withAdmins, setWithAdmins] = useState(false);
  const { data: t, isLoading, error } = useAdmin<TrafficData>("traffic", days, withAdmins ? "&include_admins=true" : "");

  const daily = useCallback((c: Colors) => ({
    data: [
      { x: t!.daily.map((d) => d.date), y: t!.daily.map((d) => d.signedIn), name: "Signed in", type: "bar" as const,
        marker: { color: c.s1, line: { color: c.card, width: 1 } }, hovertemplate: "%{y} signed in<extra></extra>" },
      { x: t!.daily.map((d) => d.date), y: t!.daily.map((d) => d.signedOut), name: "Not signed in", type: "bar" as const,
        marker: { color: c.s2, line: { color: c.card, width: 1 } }, hovertemplate: "%{y} not signed in<extra></extra>" },
    ],
    layout: { barmode: "stack" as const, bargap: 0.25, margin: { l: 36, r: 12, t: 8, b: 32 }, hovermode: "x unified" as const,
      legend: { orientation: "h" as const, x: 0, y: 1.12 }, yaxis: { tickformat: "d", title: { text: "Page views" } } },
  }), [t]);

  const { data: g } = useAdmin<GeoData>("geo", days);
  const map = useCallback((c: Colors) => ({
    data: [{ type: "scattergeo" as const, lat: g!.places.map((p) => p.lat), lon: g!.places.map((p) => p.lon),
      text: g!.places.map((p) => `${p.city || "?"}, ${p.country}`), customdata: g!.places.map((p) => [p.visits, p.accounts]),
      marker: { size: g!.places.map((p) => 8 + Math.sqrt(p.visits) * 4), color: c.s1, opacity: 0.8, line: { color: c.card, width: 2 } },
      hovertemplate: "%{text}<br>%{customdata[0]} visits · %{customdata[1]} accounts<extra></extra>" }],
    layout: { margin: { l: 0, r: 0, t: 0, b: 0 },
      geo: { projection: { type: "natural earth" as const }, fitbounds: "locations" as const, showland: true, landcolor: c.grid,
        showcountries: true, countrycolor: c.card, showocean: false, showlakes: false, bgcolor: c.card, showframe: false, coastlinecolor: c.axis } },
  }), [g]);
  const heat = useCallback((c: Colors) => ({
    data: [{ z: t!.heat, x: Array.from({ length: 24 }, (_, h) => h), y: WEEKDAYS, type: "heatmap" as const,
      colorscale: [[0, c.card], [1, c.s1]] as [number, string][], xgap: 2, ygap: 2, showscale: false,
      hovertemplate: "%{y} %{x}:00 – %{x}:59<br>%{z} page views<extra></extra>" }],
    layout: { margin: { l: 40, r: 8, t: 8, b: 32 }, yaxis: { autorange: "reversed" as const, showgrid: false },
      xaxis: { dtick: 3, showgrid: false, title: { text: "Hour of day (your time zone)" } } },
  }), [t]);

  if (isLoading) return <Loading />;
  if (error || !t) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;
  const views = t.daily.reduce((a, d) => a + d.signedIn + d.signedOut, 0);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="grid flex-1 grid-cols-2 gap-6 rounded-lg border border-line bg-card p-4 sm:grid-cols-4">
          <Stat label="Page views" value={num(views)} />
          <Stat label="Visits" value={num(t.visits.count)} sub="one visitor on one day" />
          <Stat label="Pages per visit" value={t.visits.pagesPerVisit.toFixed(1)} />
          <Stat label="Single-page visits" value={`${Math.round(t.visits.bounce * 100)}%`} />
        </div>
        <Check label="Include my own visits" checked={withAdmins} onChange={(e) => setWithAdmins(e.target.checked)} className="self-auto pb-0" />
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-[3fr_2fr]">
        <APanel title="Page views per day">
          {views ? <Plot build={daily} height={260} label="Page views per day, signed in and not signed in" /> : <Empty>No visits in this period</Empty>}
        </APanel>
        <APanel title="When people visit" aside="page views by weekday and hour">
          <Plot build={heat} height={260} label="Page views by weekday and hour" />
        </APanel>
      </div>

      <div className="mb-4 grid gap-4 xl:grid-cols-[3fr_1fr_1fr]">
        <APanel title="Where visitors are" aside="city of the internet connection">
          {g?.places.length ? <Plot build={map} height={360} label="Map of visits by city" /> : <Empty>No locations yet</Empty>}
          <div className="mt-1 text-[11px] text-ink-3">IP geolocation by <a className="underline" href="https://db-ip.com" target="_blank" rel="noreferrer">DB-IP</a></div>
        </APanel>
        <APanel title="Countries"><BarList items={t.countries} limit={12} /></APanel>
        <APanel title="Cities"><BarList items={t.cities} limit={12} /></APanel>
      </div>

      <APanel title="Pages" className="mb-4" bodyClass="p-0">
        <TableWrap>
          <table className="data w-full text-[13px]">
            <thead><tr><th>Page</th><th>Area</th><th className="text-right">Views</th><th className="text-right">Visits</th><th className="text-right">Accounts</th><th className="w-1/3"></th></tr></thead>
            <tbody>
              {t.pages.map((p) => (
                <tr key={p.name}>
                  <td className="font-medium">{p.name}</td>
                  <td className="text-ink-2">{p.area}</td>
                  <td className="text-right tabular-nums">{num(p.views)}</td>
                  <td className="text-right tabular-nums">{num(p.visitors)}</td>
                  <td className="text-right tabular-nums">{num(p.users)}</td>
                  <td><div className="h-1.5 rounded-full bg-[var(--grid)]"><div className="h-1.5 rounded-full bg-[var(--series-1)]" style={{ width: `${(100 * p.views) / Math.max(1, t.pages[0].views)}%` }} /></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        {!t.pages.length && <div className="p-4"><Empty>No page views yet</Empty></div>}
      </APanel>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <APanel title="Where visitors come from"><BarList items={t.referrers} /></APanel>
        <APanel title="Campaign links" aside="?utm_source=…"><BarList items={t.campaigns} empty="No campaign links used yet" /></APanel>
        <APanel title="First page of a visit"><BarList items={t.entries} /></APanel>
        <APanel title="Devices"><BarList items={t.devices} /></APanel>
        <APanel title="Screen width"><BarList items={t.widths} /></APanel>
        <APanel title="Browsers"><BarList items={t.browsers} /></APanel>
        <APanel title="Operating systems"><BarList items={t.os} /></APanel>
        <APanel title="Languages"><BarList items={t.languages} /></APanel>
        <APanel title="Time zones" aside="roughly where"><BarList items={t.timezones} /></APanel>
      </div>
    </>
  );
}
