import { useCallback, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import type { User } from "../../api";
import { Plot } from "../../components/Plot";
import { Empty, PageHeader, Stat } from "../../components/ui";
import { Engagement } from "./Engagement";
import { Errors } from "./Errors";
import { Features } from "./Features";
import { Live } from "./Live";
import { Groups } from "./Groups";
import { APanel, Delta, Loading, PERIODS, ago, num, pct, plural, useAdmin, useDays, type Colors, type SummaryData } from "./shared";
import { SystemTab } from "./System";
import { Traffic } from "./Traffic";
import { UserPage, Users } from "./Users";

const TABS = [["overview", "Overview"], ["live", "Live"], ["engagement", "Engagement"], ["traffic", "Traffic"], ["users", "Users"],
  ["groups", "Groups"], ["features", "Features"], ["errors", "Errors"], ["system", "System"]] as const;

/** The operator's statistics: who uses the app, how, and whether it runs well. Only for admin accounts. */
export function Admin({ user }: { user: User }) {
  const [days, setDays] = useDays();
  const { search } = useLocation();
  if (!user.isAdmin) return <Navigate to="/" replace />;
  return (
    <div className="page-enter">
      <PageHeader title="Admin" sub="Usage, accounts and health of the app. Your own visits are left out."
        actions={
          <div role="group" aria-label="Period" className="flex rounded-md border border-line bg-card p-0.5">
            {PERIODS.map((d) => (
              <button key={d} onClick={() => setDays(d)} aria-pressed={days === d}
                className={`rounded px-2.5 py-1 text-[12.5px] tabular-nums ${days === d ? "bg-active font-medium text-ink" : "text-ink-2 hover:text-ink"}`}>
                {d === 365 ? "1 year" : `${d} days`}
              </button>
            ))}
          </div>
        } />
      <nav className="mb-5 flex gap-1 overflow-x-auto border-b border-line">
        {TABS.map(([key, label]) => (
          <NavLink key={key} to={`/admin/${key}${search}`}
            className={({ isActive }) => `-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] ${isActive ? "border-accent font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}>
            {label}
          </NavLink>
        ))}
      </nav>
      <Routes>
        <Route index element={<Navigate to={`overview${search}`} replace />} />
        <Route path="overview" element={<Overview days={days} />} />
        <Route path="live" element={<Live />} />
        <Route path="engagement" element={<Engagement days={days} />} />
        <Route path="traffic" element={<Traffic days={days} />} />
        <Route path="errors" element={<Errors days={days} />} />
        <Route path="users" element={<Users />} />
        <Route path="users/:id" element={<UserPage />} />
        <Route path="groups" element={<Groups />} />
        <Route path="features" element={<Features days={days} />} />
        <Route path="system" element={<SystemTab days={days} />} />
        <Route path="*" element={<Navigate to="overview" replace />} />
      </Routes>
    </div>
  );
}

function Overview({ days }: { days: number }) {
  const { search } = useLocation();
  const { data: s, isLoading, error } = useAdmin<SummaryData>("summary", days);
  const daily = useCallback((c: Colors) => ({
    data: [
      { x: s!.series.map((r) => r.date), y: s!.series.map((r) => r.visitors), name: "Visitors", type: "scatter" as const, mode: "lines" as const,
        line: { color: c.s1, width: 2 }, hovertemplate: "%{y} visitors<extra></extra>" },
      { x: s!.series.map((r) => r.date), y: s!.series.map((r) => r.users), name: "Signed-in accounts", type: "scatter" as const, mode: "lines" as const,
        line: { color: c.s2, width: 2 }, hovertemplate: "%{y} accounts<extra></extra>" },
    ],
    layout: { margin: { l: 36, r: 12, t: 8, b: 32 }, hovermode: "x unified" as const, showlegend: true,
      legend: { orientation: "h" as const, x: 0, y: 1.12 }, yaxis: { rangemode: "tozero" as const, tickformat: "d" } },
  }), [s]);
  const growth = useCallback((c: Colors) => ({
    data: [{ x: s!.growth.map((g) => g.week), y: s!.growth.map((g) => g.total), customdata: s!.growth.map((g) => g.new), type: "scatter" as const,
      mode: "lines+markers" as const, line: { color: c.s1, width: 2, shape: "hv" as const }, marker: { size: 8, color: c.s1, line: { color: c.card, width: 2 } },
      hovertemplate: "Week of %{x|%d %b %Y}<br>%{y} accounts (+%{customdata})<extra></extra>" }],
    layout: { margin: { l: 36, r: 12, t: 8, b: 32 }, showlegend: false, yaxis: { rangemode: "tozero" as const, tickformat: "d" } },
  }), [s]);

  if (isLoading) return <Loading />;
  if (error || !s) return <Empty>Couldn't load the statistics: {(error as Error)?.message}</Empty>;
  const a = s.accounts, c = s.content;
  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Tile><Stat label="Accounts" value={num(a.total)} sub={<>+{a.new} in {s.days} days · <Delta now={a.new} before={a.newPrev} />{a.managed ? ` · ${a.managed} kept by coaches` : ""}</>} /></Tile>
        <Tile><Stat label="Active" value={num(a.total ? s.active.week : 0)} sub={`this week · ${s.active.day} today · ${s.active.month} in 30 days`} /></Tile>
        <Tile><Stat label="Visits" value={num(s.traffic.visits)} sub={<Delta now={s.traffic.visits} before={s.traffic.visitsPrev} />} /></Tile>
        <Tile><Stat label="Sessions logged" value={num(c.sessionsNew)} sub={`${num(c.sessions)} in total`} /></Tile>
        <Tile><Stat label="Coach groups" value={num(a.coaches)} sub={`${a.coached} athletes · ${c.linksPending} pending`} /></Tile>
        <Tile><Link to={`/admin/live${search}`}><Stat label="Online now" value={num(s.online)} sub={s.traffic.errors ? `${s.traffic.errors} errors this period` : `${num(c.feedbackNew)} feedback this period`} /></Link></Tile>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-[2fr_1fr]">
        <APanel title="People per day" aside={`last ${s.days} days`}>
          <Plot build={daily} height={260} label="Visitors and signed-in accounts per day" />
        </APanel>
        <APanel title="From visit to regular use" aside="this period">
          <Funnel steps={s.funnel} />
        </APanel>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-[2fr_1fr]">
        <APanel title="Accounts over time" aside="all time, per week">
          {s.growth.length ? <Plot build={growth} height={220} label="Number of accounts over time" /> : <Empty>No accounts yet</Empty>}
        </APanel>
        <APanel title="Newest accounts" bodyClass="p-0">
          <ul className="divide-y divide-[var(--border)]">
            {s.recent.map((u) => (
              <li key={u.id}>
                <Link to={`/admin/users/${u.id}`} className="flex items-baseline justify-between gap-3 px-4 py-2 text-[13px] hover:bg-hover">
                  <span className="min-w-0 truncate"><strong className="font-medium">{u.name || u.email}</strong> <span className="text-ink-3">{u.verified ? "" : "· not confirmed"}</span></span>
                  <span className="shrink-0 text-xs text-ink-3">{plural(u.sessions, "session")} · {ago(u.created)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </APanel>
      </div>

      <APanel title="Everything in the database" aside="counts only">
        <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-[13px] sm:grid-cols-3 lg:grid-cols-6">
          {[
            ["Confirmed accounts", `${num(a.verified)} (${pct(a.verified, a.total)})`],
            ["Agreed to health data", num(a.consented)],
            ["Accounts with sessions", num(a.withSessions)],
            ["Use a passkey", num(a.passkeyUsers)],
            ["Lactate measurements", num(c.measurements)],
            ["Reps", num(c.reps)],
            ["Fits done", num(c.fits.done ?? 0)],
            ["Fits failed", num(c.fits.failed ?? 0)],
            ["Fits waiting", num((c.fits.queued ?? 0) + (c.fits.running ?? 0))],
            ["Coach connections", num(c.linksActive)],
            ["Research donors", num(c.research)],
            ["Feedback", `${num(c.feedbackNew)} new · ${num(c.feedback)} in total`],
            ["Changes in the app", `${num(s.traffic.actions)} this period`],
          ].map(([k, v]) => (
            <div key={k}><dt className="text-xs text-ink-3">{k}</dt><dd className="font-medium tabular-nums">{v}</dd></div>
          ))}
        </dl>
      </APanel>
    </>
  );
}

function Tile({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-line bg-card p-4">{children}</div>;
}

/** Each step as a share of the first, plus what fell off from the step before. */
function Funnel({ steps }: { steps: { step: string; count: number }[] }) {
  const top = Math.max(1, steps[0]?.count ?? 1, ...steps.map((s) => s.count));
  return (
    <ol className="space-y-2">
      {steps.map((s, i) => {
        const prev = i ? steps[i - 1].count : null;
        return (
          <li key={s.step} title={prev != null ? `${pct(s.count, prev)} of the step before` : undefined}>
            <div className="mb-0.5 flex items-baseline justify-between gap-2 text-[13px]">
              <span className="truncate">{s.step}</span>
              <span className="shrink-0 tabular-nums">
                <strong className="font-medium">{num(s.count)}</strong>
                {prev != null && <span className="ml-1.5 text-xs text-ink-3">{pct(s.count, prev)}</span>}
              </span>
            </div>
            <div className="h-2 rounded-full bg-[var(--grid)]">
              <div className="h-2 rounded-full bg-[var(--series-1)]" style={{ width: `${s.count ? Math.max(2, (100 * s.count) / top) : 0}%` }} />
            </div>
          </li>
        );
      })}
      <li className="pt-1 text-xs text-ink-3">Sign-ups and later steps count accounts created in this period.</li>
    </ol>
  );
}
