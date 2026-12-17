import { useCallback, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { Plot } from "../../components/Plot";
import { Empty, Explain, Stat, TableWrap } from "../../components/ui";
import { APanel, BarList, Loading, duration, num, pct, useAdmin, type Colors, type EngagementData } from "./shared";

const METRICS = [["active", "Came back"], ["logged", "Logged a session"], ["analyzed", "Looked at results"]] as const;

/** Cell shade for a share 0..1: one hue, light to dark; the number is always written in the cell. */
const shade = (v: number) => `color-mix(in srgb, var(--series-1) ${Math.round(8 + v * 72)}%, var(--card))`;
const inkOn = (v: number) => (v > 0.55 ? "#fff" : "var(--ink)");

export function Engagement({ days }: { days: number }) {
  const { data: e, isLoading, error } = useAdmin<EngagementData>("engagement", Math.max(days, 7));
  const [metric, setMetric] = useState<(typeof METRICS)[number][0]>("active");
  const [open, setOpen] = useState<string | null>(null);
  const { search } = useLocation();

  const regularity = useCallback((c: Colors) => ({
    data: [{ x: e!.regularity.map((r) => String(r.weeks)), y: e!.regularity.map((r) => r.count), type: "bar" as const,
      marker: { color: c.s1 }, hovertemplate: "%{y} accounts logged in %{x} of the last 8 weeks<extra></extra>" }],
    layout: { margin: { l: 32, r: 8, t: 8, b: 40 }, showlegend: false, bargap: 0.3,
      xaxis: { title: { text: "Weeks with a logged session, of the last 8" } }, yaxis: { tickformat: "d" } },
  }), [e]);

  if (isLoading) return <Loading />;
  if (error || !e) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;
  const total = e.segments.reduce((a, s) => a + s.count, 0);
  const cohorts = e.cohorts[metric];
  const maxOffset = Math.max(0, ...cohorts.map((c) => c.values.length - 1));
  const segCols = e.segments.filter((s) => s.key !== "idle" && s.key !== "browse" && s.count > 0);
  const toolMax = Math.max(1, ...Object.values(e.tools.bySegment).flat());
  const f = e.form;

  return (
    <>
      <APanel title="What people do" aside={`last ${e.days} days, your account left out`} className="mb-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {e.segments.map((s) => (
            <button key={s.key} onClick={() => setOpen(open === s.key ? null : s.key)} aria-expanded={open === s.key}
              className={`rounded-md border p-3 text-left transition hover:border-accent ${open === s.key ? "border-accent bg-active" : "border-line"}`}>
              <div className="text-[12px] text-ink-2">{s.label}</div>
              <div className="text-2xl font-semibold tabular-nums">{s.count}</div>
              <div className="text-xs text-ink-3">{pct(s.count, total)} of accounts</div>
            </button>
          ))}
        </div>
        {open && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {e.segments.find((s) => s.key === open)!.users.map((u) => (
              <Link key={u.id} to={`/admin/users/${u.id}${search}`} className="rounded-full border border-line px-2 py-0.5 text-[12.5px] hover:border-accent">{u.name}</Link>
            ))}
            {!e.segments.find((s) => s.key === open)!.users.length && <span className="text-[13px] text-ink-3">Nobody</span>}
          </div>
        )}
        <Explain className="mt-3" title="How the groups are made">
          <p><strong>Logs</strong>: entered at least one session in the period (form, watch file or Telegram bot; imports don't count).
            <strong> Looks at results</strong>: opened the Overview, a session's page, the Planner or Insights at least twice.
            Coaching only: looked at athletes' data or kept profiles for athletes, nothing of their own. Only looked around:
            signed in, but neither. Click a group to see who is in it.</p>
        </Explain>
      </APanel>

      <div className="mb-4 grid gap-4 xl:grid-cols-2">
        <APanel title="Which tools each group uses" aside="accounts per tool" bodyClass="p-0">
          {e.tools.names.length ? (
            <TableWrap>
              <table className="data w-full text-[13px]">
                <thead><tr><th>Tool</th>{segCols.map((s) => <th key={s.key} className="text-right">{s.label}</th>)}</tr></thead>
                <tbody>
                  {e.tools.names.map((t, i) => (
                    <tr key={t}>
                      <td className="font-medium">{t}</td>
                      {segCols.map((s) => {
                        const v = e.tools.bySegment[s.key]?.[i] ?? 0;
                        return <td key={s.key} className="text-right tabular-nums" style={v ? { background: shade(v / toolMax), color: inkOn(v / toolMax) } : undefined}
                          title={`${v} of ${s.count} accounts`}>{v ? `${v} (${pct(v, s.count)})` : "–"}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableWrap>
          ) : <div className="p-4"><Empty>Nobody looked at results yet</Empty></div>}
        </APanel>

        <APanel title="Do they keep logging?">
          <Plot build={regularity} height={220} label="Accounts by number of weeks with a logged session" />
          <div className="mt-3 grid gap-4 sm:grid-cols-2">
            <div><div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-3">Time between two logged sessions</div><BarList items={e.gaps} /></div>
            <div><div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-3">Days active in this period</div><BarList items={e.frequency} />
              <div className="mt-2 text-xs text-ink-3">Stickiness (daily ÷ monthly active): {e.stickiness == null ? "–" : `${Math.round(e.stickiness * 100)}%`}</div></div>
          </div>
        </APanel>
      </div>

      <APanel title="Do they come back? (by sign-up week)" className="mb-4" bodyClass="p-0"
        aside={
          <div role="group" aria-label="Measure" className="flex rounded-md border border-line p-0.5">
            {METRICS.map(([k, l]) => (
              <button key={k} onClick={() => setMetric(k)} aria-pressed={metric === k}
                className={`rounded px-2 py-0.5 text-[12px] ${metric === k ? "bg-active font-medium text-ink" : "text-ink-2"}`}>{l}</button>
            ))}
          </div>
        }>
        {cohorts.length ? (
          <TableWrap>
            <table className="data w-full text-[12.5px]">
              <thead><tr><th>Signed up</th><th className="text-right">Accounts</th>{Array.from({ length: maxOffset + 1 }, (_, i) => <th key={i} className="text-center">{i === 0 ? "Week 0" : `+${i}`}</th>)}</tr></thead>
              <tbody>
                {cohorts.map((c) => (
                  <tr key={c.week}>
                    <td className="whitespace-nowrap tabular-nums">{new Date(c.week).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</td>
                    <td className="text-right tabular-nums">{c.size}</td>
                    {Array.from({ length: maxOffset + 1 }, (_, i) => {
                      const v = c.values[i];
                      return v == null ? <td key={i} /> : (
                        <td key={i} className="text-center tabular-nums" style={{ background: shade(v), color: inkOn(v) }} title={`${Math.round(v * c.size)} of ${c.size}`}>
                          {Math.round(v * 100)}%
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        ) : <div className="p-4"><Empty>No sign-ups in the last 12 weeks</Empty></div>}
        <Explain className="px-4 py-3" title="How to read this">
          <p>Each row is the accounts that signed up in that week. A cell is the share of them who did the chosen thing in the
            week after signing up (+1), two weeks after (+2) and so on. Good apps keep a stable share after the first few weeks.</p>
        </Explain>
      </APanel>

      <div className="mb-4 grid gap-4 xl:grid-cols-3">
        <APanel title="Time until it's useful" bodyClass="p-0" className="xl:col-span-2">
          <TableWrap>
            <table className="data w-full text-[13px]">
              <thead><tr><th>After signing up</th><th className="text-right">Typical</th>{e.timeToValue.steps[0]?.buckets.map((b) => <th key={b.name} className="text-right">{b.name}</th>)}</tr></thead>
              <tbody>
                {e.timeToValue.steps.map((s) => (
                  <tr key={s.key}>
                    <td className="font-medium">{s.label}</td>
                    <td className="text-right tabular-nums">{s.medianHours == null ? "–" : s.medianHours < 48 ? duration(s.medianHours * 3600) : `${Math.round(s.medianHours / 24)} days`}</td>
                    {s.buckets.map((b) => <td key={b.name} className="text-right tabular-nums">{num(b.count)}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <div className="px-4 py-2 text-xs text-ink-3">{e.timeToValue.unconfirmed} accounts never confirmed their e-mail.</div>
        </APanel>
        <APanel title="Where sign-ups come from"><BarList items={e.signupSources} empty="No sign-ups in this period" /></APanel>
      </div>

      <APanel title="Logging a session" aside="the 3-step form, new sessions">
        {f.opened ? (
          <div className="grid gap-6 lg:grid-cols-3">
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-3">How far people get</div>
              <BarList items={[{ name: "Opened the form", count: f.opened }, { name: "Reached step 2 (reps)", count: f.step2 },
                { name: "Reached step 3 (times, lactate)", count: f.step3 }, { name: "Saved", count: f.saved }]} total={f.opened} />
            </div>
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-3">Left without saving, at step</div>
              <BarList items={f.abandonedAt.map((a) => ({ name: `Step ${a.step}`, count: a.count }))} empty="Nobody left" />
              <div className="mt-3 grid grid-cols-2 gap-4">
                <Stat label="Typical time" value={duration(f.medianSeconds)} sub="open to saved" />
                <Stat label="Edits" value={num(f.edits)} sub="saved changes" />
              </div>
            </div>
            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-3">Helpers used in saved sessions</div>
              <BarList items={[{ name: "Watch file", count: f.helpers.watch }, { name: "Quick lines", count: f.helpers.quick },
                { name: "Workout text", count: f.helpers.text }]} total={Math.max(1, f.saved)} />
              <div className="mb-2 mt-4 text-xs font-medium uppercase tracking-wide text-ink-3">Saved on</div>
              <BarList items={f.devices} />
            </div>
          </div>
        ) : <Empty>Nobody opened the form in this period (counted since this version)</Empty>}
      </APanel>
    </>
  );
}
