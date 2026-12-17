import { ArrowLeft } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Plot } from "../../components/Plot";
import { Empty, Input, Muted, Select, Stat, TableWrap } from "../../components/ui";
import { APanel, Badge, BarList, Loading, SEGMENT_LABELS, ago, dateTime, day, duration, num, useAdmin, type Colors, type Segment, type UserDetail, type UserRow } from "./shared";

type SortKey = "lastSeen" | "created" | "sessions" | "measurements" | "views30" | "activeDays30" | "name";
const SORTS: [SortKey, string][] = [["lastSeen", "Last seen"], ["created", "Newest"], ["sessions", "Most sessions"],
  ["activeDays30", "Most active days"], ["views30", "Most page views"], ["measurements", "Most measurements"], ["name", "Name"]];

type Filter = "all" | "active" | "coaches" | "coached" | "nosessions" | "unconfirmed" | `seg:${Segment}`;
const FILTERS: [Filter, string][] = [["all", "Everyone"], ["active", "Active in 7 days"], ["coaches", "Coaches"],
  ["coached", "Coached athletes"], ["nosessions", "No sessions yet"], ["unconfirmed", "E-mail not confirmed"],
  ...(Object.entries(SEGMENT_LABELS) as [Segment, string][]).map(([k, l]) => [`seg:${k}`, `Last 30 days: ${l}`] as [Filter, string])];
const SEGMENT_TONE: Record<Segment, "good" | "accent" | "muted" | "warn"> = {
  both: "good", logs: "accent", looks: "accent", coach: "accent", browse: "muted", idle: "muted", managed: "muted",
};

export function Users() {
  const { data, isLoading, error } = useAdmin<{ users: UserRow[] }>("users");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<SortKey>("lastSeen");
  const [filter, setFilter] = useState<Filter>("all");
  const navigate = useNavigate();
  const { search } = useLocation();
  const rows = useMemo(() => {
    const week = Date.now() - 7 * 86400_000;
    const needle = q.trim().toLowerCase();
    const list = (data?.users ?? []).filter((u) =>
      (!needle || `${u.name} ${u.email} ${u.managedBy ?? ""}`.toLowerCase().includes(needle)) &&
      (filter === "all" || filter === `seg:${u.segment}` || (filter === "active" && u.lastSeen && new Date(u.lastSeen).getTime() > week) ||
        (filter === "coaches" && u.athletes + u.managedAthletes > 0) || (filter === "coached" && u.coaches > 0) ||
        (filter === "nosessions" && u.sessions === 0) || (filter === "unconfirmed" && !u.verified)));
    const value = (u: UserRow) => (sort === "name" ? (u.name || u.email).toLowerCase() : (u[sort] ?? ""));
    return [...list].sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      const order = x < y ? -1 : x > y ? 1 : 0;
      return sort === "name" ? order : -order;
    });
  }, [data, q, sort, filter]);

  if (isLoading) return <Loading />;
  if (error || !data) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input placeholder="Search name or e-mail" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" aria-label="Search" />
        <div className="w-48"><Select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="Show">
          {FILTERS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select></div>
        <div className="w-48"><Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} aria-label="Sort by">
          {SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </Select></div>
        <span className="text-[13px] text-ink-3">{rows.length} of {data.users.length} accounts</span>
      </div>
      <APanel bodyClass="p-0">
        <TableWrap>
          <table className="data w-full text-[13px]">
            <thead>
              <tr>
                <th>Account</th><th>Joined</th><th>Last seen</th><th className="text-right">Sessions</th><th className="text-right">Lactate</th>
                <th>Last session</th><th>Coaching</th><th>Last 30 days</th><th>Uses most</th><th>Place</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id} onClick={() => navigate(`/admin/users/${u.id}${search}`)} className="cursor-pointer">
                  <td>
                    <div className="font-medium">{u.name || <Muted>no name</Muted>} {u.isAdmin && <Badge tone="accent">admin</Badge>}</div>
                    <div className="text-xs text-ink-3">{u.managedBy ? `no account, kept by ${u.managedBy}` : u.email}</div>
                    <div className="mt-0.5 flex flex-wrap gap-1">
                      {!u.verified && <Badge tone="warn">not confirmed</Badge>}
                      {u.verified && !u.consent && <Badge tone="warn">no health consent</Badge>}
                      {u.fitsFailed > 0 && <Badge tone="warn">{u.fitsFailed} failed fits</Badge>}
                      {u.passkeys > 0 && <Badge tone="muted">passkey</Badge>}
                      {u.watchDays > 0 && <Badge tone="muted">watch data</Badge>}
                    </div>
                  </td>
                  <td className="whitespace-nowrap tabular-nums">{day(u.created)}</td>
                  <td className="whitespace-nowrap">{ago(u.lastSeen)}</td>
                  <td className="text-right tabular-nums">{num(u.sessions)}</td>
                  <td className="text-right tabular-nums">{num(u.measurements)}</td>
                  <td className="whitespace-nowrap tabular-nums">{u.lastSession ?? "–"}</td>
                  <td className="whitespace-nowrap text-xs">
                    {u.athletes > 0 && <div>coach of {u.athletes}</div>}
                    {u.managedAthletes > 0 && <div>keeps {u.managedAthletes} without account</div>}
                    {u.coaches > 0 && <div>{u.coaches} coach{u.coaches > 1 ? "es" : ""}</div>}
                    {u.pendingLinks > 0 && <div className="text-ink-3">{u.pendingLinks} asked</div>}
                    {!u.athletes && !u.coaches && !u.pendingLinks && !u.managedAthletes && <Muted>–</Muted>}
                  </td>
                  <td className="text-xs">
                    <Badge tone={SEGMENT_TONE[u.segment]}>{SEGMENT_LABELS[u.segment]}</Badge>
                    {u.segment !== "managed" && <div className="mt-0.5 text-ink-3 tabular-nums">{u.activeDays30} days · {u.logged30} logged · {u.analysis30} result views</div>}
                  </td>
                  <td className="text-xs text-ink-2">{u.topFeatures.join(", ") || "–"}</td>
                  <td className="whitespace-nowrap text-xs text-ink-2">{u.place ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        {!rows.length && <div className="p-4"><Empty>Nobody matches</Empty></div>}
      </APanel>
    </>
  );
}

const SOURCES: Record<string, string> = { web: "form", bot: "Telegram bot", import: "sheet import", watch: "watch file" };

export function UserPage() {
  const { id } = useParams();
  const { search } = useLocation();
  const { data: d, isLoading, error } = useAdmin<UserDetail>(`users/${id}`);

  const activity = useCallback((c: Colors) => ({
    data: [
      { x: d!.daily.map((r) => r.date), y: d!.daily.map((r) => r.analysis), name: "Looked at results", type: "bar" as const,
        marker: { color: c.s1, line: { color: c.card, width: 1 } }, hovertemplate: "%{y} result views<extra></extra>" },
      { x: d!.daily.map((r) => r.date), y: d!.daily.map((r) => r.views - r.analysis), name: "Other pages", type: "bar" as const,
        marker: { color: c.prior, line: { color: c.card, width: 1 } }, hovertemplate: "%{y} other pages<extra></extra>" },
      { x: d!.daily.map((r) => r.date), y: d!.daily.map((r) => r.logged), name: "Sessions logged", type: "bar" as const,
        marker: { color: c.s2, line: { color: c.card, width: 1 } }, hovertemplate: "%{y} sessions logged<extra></extra>" },
    ],
    layout: { barmode: "stack" as const, margin: { l: 32, r: 8, t: 8, b: 32 }, hovermode: "x unified" as const,
      legend: { orientation: "h" as const, x: 0, y: 1.14 }, yaxis: { tickformat: "d" } },
  }), [d]);
  const months = useCallback((c: Colors) => ({
    data: [{ x: d!.sessionMonths.map((m) => m.month), y: d!.sessionMonths.map((m) => m.count), type: "bar" as const,
      marker: { color: c.s1 }, hovertemplate: "%{x|%b %Y}: %{y} sessions<extra></extra>" }],
    layout: { margin: { l: 32, r: 8, t: 8, b: 32 }, showlegend: false, yaxis: { tickformat: "d" }, xaxis: { type: "date" as const } },
  }), [d]);

  if (isLoading) return <Loading />;
  if (error || !d) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;
  const u = d.user, s = d.stats;
  return (
    <>
      <Link to={`/admin/users${search}`} className="mb-3 inline-flex items-center gap-1 text-[13px] text-ink-2 hover:text-ink"><ArrowLeft size={14} /> All accounts</Link>
      <div className="mb-4 rounded-lg border border-line bg-card p-4">
        <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="text-lg font-semibold tracking-tight">{u.name || u.email}</h2>
          <span className="text-[13px] text-ink-2">{u.email}</span>
          {u.isAdmin && <Badge tone="accent">admin</Badge>}
          <Badge tone={SEGMENT_TONE[u.segment]}>{u.segment === "managed" ? `no account, kept by ${u.managedBy}` : `30 days: ${SEGMENT_LABELS[u.segment]}`}</Badge>
          <Badge tone={u.verified ? "good" : "warn"}>{u.verified ? `confirmed ${day(u.verified)}` : "e-mail not confirmed"}</Badge>
          <Badge tone={u.consent ? "good" : "warn"}>{u.consent ? "health data consent" : "no health consent"}</Badge>
          <span className="text-xs text-ink-3">joined {day(u.created)} · last seen {ago(u.lastSeen)} · {u.units}</span>
        </div>
        <div className="grid grid-cols-2 gap-6 sm:grid-cols-3 lg:grid-cols-6">
          <Stat label="Sessions" value={num(s.sessions)} sub={Object.entries(s.sources).map(([k, v]) => `${v} ${SOURCES[k] ?? k}`).join(" · ") || "none"} />
          <Stat label="Lactate values" value={num(s.measurements)} sub={s.lastSession ? `last session ${s.lastSession}` : "–"} />
          <Stat label="Fits" value={num(s.fits)} sub={`${s.fitsFailed} failed · last ${ago(s.lastFit)}`} />
          <Stat label="Coaching" value={`${s.athletes + s.managedAthletes} / ${s.coaches}`} sub={`athletes / coaches${s.managedAthletes ? ` · ${s.managedAthletes} without account` : ""}`} />
          <Stat label="Set up" value={num(s.shoes)} sub={`shoes · ${s.cycles} seasons · ${s.phases} breaks`} />
          <Stat label="Devices" value={num(s.devices)} sub={`${s.passkeys} passkeys · ${s.feedback} feedback`} />
        </div>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <APanel title="Activity" aside="last 90 days">
          <Plot build={activity} height={220} label="Page views and changes per day" />
        </APanel>
        <APanel title="Sessions per month" aside="by session date">
          {d.sessionMonths.length ? <Plot build={months} height={220} label="Sessions per month" /> : <Empty>No sessions</Empty>}
        </APanel>
      </div>

      <div className="mb-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <APanel title="Pages used" aside="all time"><BarList items={d.features} limit={12} /></APanel>
        <APanel title="What they did" aside="all time"><BarList items={d.actions} limit={12} /></APanel>
        <APanel title="Coaching">
          {d.links.length ? (
            <ul className="space-y-1.5 text-[13px]">
              {d.links.map((l) => (
                <li key={l.id + l.role} className="flex items-baseline justify-between gap-2">
                  <span><Muted>{l.role === "coach" ? (l.status === "managed" ? "Kept by" : "Coached by") : (l.status === "managed" ? "Keeps" : "Coaches")}</Muted> <Link className="font-medium text-accent" to={`/admin/users/${l.id}${search}`}>{l.name}</Link></span>
                  <span className="text-xs text-ink-3">{l.status === "pending" ? "pending" : `since ${day(l.since)}`}</span>
                </li>
              ))}
            </ul>
          ) : <div className="text-[13px] text-ink-3">No coach connections</div>}
          {d.coachViews.length > 0 && (
            <div className="mt-4">
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-3">Looked at, as coach</div>
              <BarList items={d.coachViews.map((v) => ({ name: v.name, count: v.views }))} />
            </div>
          )}
          {d.places.length > 0 && (
            <div className="mt-4">
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-ink-3">Where from</div>
              <BarList items={d.places} limit={5} />
            </div>
          )}
        </APanel>
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2">
        <APanel title="Devices" aside="sign-ins" bodyClass="p-0">
          <TableWrap>
            <table className="data w-full text-[13px]">
              <thead><tr><th>Device</th><th>Signed in</th><th>Last seen</th></tr></thead>
              <tbody>{d.devices.map((x, i) => (
                <tr key={i}><td>{x.device} · {x.browser} · {x.os} {x.expired && <Muted>(expired)</Muted>}</td><td className="tabular-nums">{day(x.signedIn)}</td><td>{ago(x.lastSeen)}</td></tr>
              ))}</tbody>
            </table>
          </TableWrap>
        </APanel>
        <APanel title="Model fits" aside="latest 20" bodyClass="p-0">
          <TableWrap>
            <table className="data w-full text-[13px]">
              <thead><tr><th>Queued</th><th>Status</th><th className="text-right">Took</th><th>Error</th></tr></thead>
              <tbody>{d.runs.map((r, i) => (
                <tr key={i}><td className="whitespace-nowrap tabular-nums">{dateTime(r.created)}</td>
                  <td><Badge tone={r.status === "done" ? "good" : r.status === "failed" ? "warn" : "muted"}>{r.status}</Badge></td>
                  <td className="text-right tabular-nums">{duration(r.seconds)}</td><td className="text-xs text-ink-2">{r.error}</td></tr>
              ))}</tbody>
            </table>
          </TableWrap>
        </APanel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <APanel title="Latest activity" bodyClass="p-0">
          <ul className="max-h-96 divide-y divide-[var(--border)] overflow-y-auto text-[13px]">
            {d.recent.map((e, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 px-4 py-1.5">
                <span><span className={e.kind === "error" ? "text-warn" : e.kind === "view" ? "" : "font-medium"}>{e.name}</span>{e.scope === "coach" && <Muted> · as coach</Muted>}</span>
                <span className="shrink-0 text-xs text-ink-3 tabular-nums">{[e.device, e.place].filter(Boolean).join(" · ")} · {dateTime(e.at)}</span>
              </li>
            ))}
            {!d.recent.length && <li className="px-4 py-3 text-ink-3">Nothing recorded yet</li>}
          </ul>
        </APanel>
        <APanel title="Feedback">
          {d.feedback.length ? (
            <ul className="space-y-3 text-[13px]">
              {d.feedback.map((f, i) => (
                <li key={i}><div className="text-xs text-ink-3">{f.category} · {f.page} · {dateTime(f.created)}</div><div className="whitespace-pre-wrap">{f.message}</div></li>
              ))}
            </ul>
          ) : <div className="text-[13px] text-ink-3">No feedback</div>}
        </APanel>
      </div>
    </>
  );
}
