import { useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Check, Empty, Muted } from "../../components/ui";
import { layout } from "./graph";
import { APanel, Loading, ago, num, plural, useAdmin, type NetworkData } from "./shared";

export function Groups() {
  const { data, isLoading, error } = useAdmin<NetworkData>("network");
  const [everyone, setEveryone] = useState(false);
  const [hover, setHover] = useState<string | null>(null);
  const navigate = useNavigate();
  const { search } = useLocation();

  const nodes = useMemo(() => (data ? layout(everyone ? data.nodes : data.nodes.filter((n) => n.connected), data.edges) : []), [data, everyone]);
  const byId = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const groups = useMemo(() => {
    if (!data) return [];
    const people = new Map(data.nodes.map((n) => [n.id, n]));
    const coaches = [...new Set(data.edges.map((e) => e.coach))];
    return coaches.map((id) => ({
      coach: people.get(id)!,
      athletes: data.edges.filter((e) => e.coach === id).map((e) => ({ ...people.get(e.athlete)!, status: e.status, since: e.since, views30: e.views30 })),
    })).sort((a, b) => b.athletes.length - a.athletes.length);
  }, [data]);

  if (isLoading) return <Loading />;
  if (error || !data) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;

  const near = new Set<string>();
  if (hover) {
    near.add(hover);
    for (const e of data.edges) if (e.coach === hover || e.athlete === hover) { near.add(e.coach); near.add(e.athlete); }
  }
  const pad = 60;
  const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
  const [minX, maxX, minY, maxY] = nodes.length ? [Math.min(...xs) - pad, Math.max(...xs) + pad + 60, Math.min(...ys) - pad, Math.max(...ys) + pad] : [0, 100, 0, 100];
  // Never zoom in past life size: with few people the picture stays small instead of blowing up the labels.
  const width = Math.max(maxX - minX, 560), height = Math.max(maxY - minY, 320);
  const viewBox = `${(minX + maxX - width) / 2} ${(minY + maxY - height) / 2} ${width} ${height}`;
  const unconnected = data.nodes.filter((n) => !n.connected).length;

  return (
    <>
      <APanel title="Who coaches whom" className="mb-4"
        aside={<Check label={`Show people without a coach (${unconnected})`} checked={everyone} onChange={(e) => setEveryone(e.target.checked)} className="self-auto pb-0 text-xs" />}>
        <div className="mb-2 flex flex-wrap gap-4 text-xs text-ink-2">
          <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="5" fill="var(--series-2)" /></svg>Coach</span>
          <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="5" fill="var(--series-1)" /></svg>Athlete</span>
          <span className="inline-flex items-center gap-1.5"><svg width="24" height="8" aria-hidden><line x1="0" y1="4" x2="24" y2="4" stroke="var(--ink-3)" strokeWidth="2" /></svg>Shares data</span>
          <span className="inline-flex items-center gap-1.5"><svg width="12" height="12" aria-hidden><circle cx="6" cy="6" r="4.5" fill="var(--card)" stroke="var(--series-1)" strokeWidth="2" /></svg>Athlete without account</span>
          <span className="inline-flex items-center gap-1.5"><svg width="24" height="8" aria-hidden><line x1="0" y1="4" x2="24" y2="4" stroke="var(--ink-3)" strokeWidth="2" strokeDasharray="4 3" /></svg>Asked, not accepted yet</span>
          <span className="text-ink-3">Bigger circle = more sessions, thicker line = the coach looked more often (30 days). Click a person for details.</span>
        </div>
        {nodes.length === 0 ? <Empty>No coach connections yet</Empty> : (
          <svg viewBox={viewBox} className="h-auto w-full" style={{ maxHeight: 720 }} role="img" aria-label="Network of coaches and athletes">
            {data.edges.map((e) => {
              const a = byId.get(e.coach), b = byId.get(e.athlete);
              if (!a || !b) return null;
              const dim = hover && !(near.has(e.coach) && near.has(e.athlete));
              return (
                <line key={e.coach + e.athlete} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--ink-3)" strokeWidth={1.5 + Math.min(5, Math.sqrt(e.views30))}
                  strokeDasharray={e.status === "pending" ? "5 4" : undefined} opacity={dim ? 0.15 : 0.7}>
                  <title>{e.status === "pending" ? "Asked, not accepted yet" : `Looked ${e.views30}× in 30 days${e.lastView ? `, last ${ago(e.lastView)}` : ""}`}</title>
                </line>
              );
            })}
            {nodes.map((n) => {
              const dim = hover && !near.has(n.id);
              return (
                <g key={n.id} transform={`translate(${n.x},${n.y})`} opacity={dim ? 0.25 : 1} className="cursor-pointer"
                  onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} onClick={() => navigate(`/admin/users/${n.id}${search}`)}>
                  <title>{`${n.name}${n.email ? ` (${n.email})` : " (no account)"}\n${n.sessions} sessions${n.managed ? "" : ` · last seen ${ago(n.lastSeen)}`}${n.coach ? `\nlooked at athletes ${n.coachViews30}× in 30 days` : ""}`}</title>
                  <circle r={n.r + 6} fill="transparent" />
                  {n.managed
                    ? <circle r={n.r - 1} fill="var(--card)" stroke="var(--series-1)" strokeWidth={2.5} />
                    : <circle r={n.r} fill={n.coach ? "var(--series-2)" : "var(--series-1)"} stroke="var(--card)" strokeWidth={2} />}
                  <text x={n.r + 4} y={4} fontSize={13} fill="var(--ink-2)" fontWeight={n.coach ? 600 : 400}>{n.name}</text>
                </g>
              );
            })}
          </svg>
        )}
      </APanel>

      <h2 className="mb-2 text-base font-semibold tracking-tight">Training groups</h2>
      {groups.length === 0 ? <Empty>Nobody coaches anyone yet</Empty> : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((g) => (
            <APanel key={g.coach.id} title={g.coach.name} aside={`${g.athletes.filter((a) => a.status !== "pending").length} athletes · looked ${g.coach.coachViews30}× in 30 days`} bodyClass="p-0">
              <ul className="divide-y divide-[var(--border)] text-[13px]">
                {g.athletes.map((a) => (
                  <li key={a.id}>
                    <Link to={`/admin/users/${a.id}${search}`} className="flex items-baseline justify-between gap-2 px-4 py-2 hover:bg-hover">
                      <span>{a.name} {a.status === "pending" && <Muted>· asked</Muted>}{a.status === "managed" && <Muted>· no account</Muted>}</span>
                      <span className="text-xs text-ink-3 tabular-nums">{plural(a.sessions, "session")} · {a.views30 ? `looked ${a.views30}×` : "not looked at"}{a.managed ? "" : ` · ${ago(a.lastSeen)}`}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <Link to={`/admin/users/${g.coach.id}${search}`} className="block border-t border-line px-4 py-2 text-xs text-ink-3 hover:text-ink">
                Coach: {g.coach.email} · own sessions: {num(g.coach.sessions)}
              </Link>
            </APanel>
          ))}
        </div>
      )}
    </>
  );
}
