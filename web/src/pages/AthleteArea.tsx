import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, Pencil, Plus } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, NavLink, Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { api, type Run } from "../api";
import { analysisById, analysisId, byDateDesc, testedPace, useAnalysis, useScope, useSessions } from "../data";
import { pace, signedS } from "../format";
import type { SessionRecord } from "../sessions";
import type { Summary } from "../types";
import { Button, Empty, Explain, Muted, PageHeader, Panel, Pill, Skeleton, Spinner, Stat, TableWrap } from "../components/ui";
import { FeedbackInvite } from "../components/Feedback";
import { PlannerView } from "../report/Planner";
import { CorrectionNote, TrainingCheck, TrainingTab } from "../report/Training";
import { Curve, DataQuality, Factors, HeartRate, KeyNumbers, SessionCompare, Shoes, StandardConditions, TargetPaces, TrendChart, TrendExplain, segmentText } from "../report/Sections";
import { SessionEdit } from "./SessionEdit";

const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(" ");

/** Every page about one athlete's data. Mounted at "/" for the user and at "/athletes/:id" for a coached athlete. */
export function AthleteArea() {
  const { canEdit } = useScope();
  return (
    <div className="page-enter">
      <Routes>
        <Route index element={<Overview />} />
        <Route path="planner" element={<WithSummary title="Planner" sub="Pace per rep for a target lactate, from your own data.">{(s) => <PlannerView s={s} />}</WithSummary>} />
        <Route path="sessions" element={<SessionList />} />
        {canEdit && <Route path="sessions/new" element={<SessionEdit isNew />} />}
        {canEdit && <Route path="sessions/:id/edit" element={<SessionEdit />} />}
        <Route path="sessions/:id" element={<SessionDetail />} />
        <Route path="insights" element={<Navigate to="factors" replace />} />
        <Route path="insights/:tab" element={<Insights />} />
        <Route path="*" element={<Navigate to="." replace />} />
      </Routes>
    </div>
  );
}

const link = (base: string, path: string) => `${base}${path}` || "/";

/** Loads the analysis and shows its state; renders children only when there is a summary. */
function WithSummary({ title, sub, actions, top, children }: { title: string; sub?: ReactNode; actions?: ReactNode; top?: ReactNode; children: (s: Summary) => ReactNode }) {
  const { athleteId, canEdit } = useScope();
  const { data, error, isLoading } = useAnalysis(athleteId);
  const qc = useQueryClient();
  const refresh = useMutation({
    mutationFn: () => api(`/api/athletes/${athleteId}/analysis/refresh`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["analysis", athleteId] }),
  });
  const s = data?.summary;
  return (
    <>
      <PageHeader title={title} sub={sub} actions={<>{data && <RunStatus pending={data.pending} failed={data.failed} />}{actions}</>} />
      {top}
      {data?.pending && <FitProgress pending={data.pending} shown={data.run} />}
      {isLoading ? <LoadingBlocks /> : error ? <p className="text-warn">{(error as Error).message}</p> : !s ? (
        <Empty>
          <p className="mb-3">{data!.pending ? "The first analysis is being made; see the progress above." : "No analysis yet. It appears a few minutes after the first sessions with lactate values are saved."}</p>
          {canEdit && !data!.pending && <Button variant="ghost" onClick={() => refresh.mutate()}>Run the analysis now</Button>}
        </Empty>
      ) : children(s)}
    </>
  );
}

function LoadingBlocks() {
  return (
    <div className="grid gap-4">
      <Skeleton className="h-24" />
      <div className="grid gap-4 lg:grid-cols-2"><Skeleton className="h-72" /><Skeleton className="h-72" /></div>
    </div>
  );
}

function RunStatus({ pending, failed }: { pending: Run | null; failed: Run | null }) {
  if (pending) return null; // FitProgress below the header says more
  if (failed) return <span className="text-xs text-warn" title={failed.error ?? ""}>Last update failed</span>;
  return null;
}

const minutes = (s: number) => (s < 60 ? "less than a minute" : `about ${Math.round(s / 60)} min`);

/** A fit takes minutes (one at a time on a small server): say so, with a rough time left, so nobody wonders why
 * a new session doesn't show yet. Counts down every second; the analysis query looks for the result every 10 s. */
function FitProgress({ pending, shown }: { pending: Run; shown: Run | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const eta = pending.eta ?? { expectedSeconds: 480, waitSeconds: 0, ahead: 0 };
  const running = pending.status === "running" && pending.startedAt;
  const elapsed = running ? Math.max(0, (now - new Date(pending.startedAt!).getTime()) / 1000) : 0;
  const left = running ? eta.expectedSeconds - elapsed : eta.waitSeconds + eta.expectedSeconds;
  const progress = running ? Math.min(elapsed / eta.expectedSeconds, 0.97) : 0;
  const status = !running
    ? eta.ahead > 0 ? `Waiting for ${eta.ahead} other ${eta.ahead === 1 ? "analysis" : "analyses"} first, then ${minutes(eta.expectedSeconds)}.` : "Starting…"
    : left > 20 ? `${minutes(left)} left.` : left > -60 ? "Almost done…" : "Taking longer than usual, almost done…";
  const since = shown?.finishedAt ? new Date(shown.finishedAt).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
  return (
    <div role="status" className="mb-4 rounded-lg border border-line bg-card px-4 py-3">
      <div className="flex flex-wrap items-baseline gap-x-2 text-[13px]">
        <Spinner /><span className="font-medium">Updating the analysis with the latest sessions.</span>
        <span className="text-ink-2 tabular-nums">{status}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--grid)]" aria-hidden>
        <div className={cx("h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear", !running && "w-1/12 animate-pulse")}
          style={running ? { width: `${Math.max(progress * 100, 3)}%` } : undefined} />
      </div>
      <p className="mt-1.5 text-xs text-ink-3">
        {since ? `Until then the numbers are from ${since}. ` : ""}The page updates by itself; you can leave it and come back.
      </p>
    </div>
  );
}

// ---------- Overview ----------

function Overview() {
  const { athleteId, base, canEdit } = useScope();
  const { data } = useAnalysis(athleteId);
  const corr = data?.correction ?? null;
  const updated = data?.run?.finishedAt ? new Date(data.run.finishedAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : null;
  return (
    <WithSummary
      title="Overview"
      top={!base && <FeedbackInvite dismissKey={athleteId} />}
      sub={data?.summary && <>{data.summary.data_summary.n_sessions} sessions · {data.summary.data_summary.date_range[0]} to {data.summary.data_summary.date_range[1]}{updated && ` · updated ${updated}`}</>}
      actions={canEdit && <Link to={link(base, "/sessions/new")} className="hidden items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-110 sm:inline-flex lg:hidden"><Plus size={15} /> Log session</Link>}
    >
      {(s) => (
        <div className="grid gap-4 [&>*]:min-w-0">
          <Panel>
            <p className="mb-4 text-[15px] font-medium">{s.headline}</p>
            <KeyNumbers s={s} nowS={corr && corr.median_s >= 2 ? { median: corr.median_s, lo: corr.lo_s, hi: corr.hi_s } : undefined} />
            <StandardConditions s={s} />
          </Panel>
          {corr && corr.median_s >= 2 && <CorrectionNote c={corr} />}
          {corr && <TrainingCheck c={corr} />}
          <div className="grid gap-4 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] [&>*]:min-w-0">
            <Panel title="Fitness trend" aside="pace at 2.0 and 3.0 mmol/L, standard conditions" bodyClass="p-2">
              <TrendChart s={s} height={380} />
              <div className="px-2 pb-2"><TrendExplain s={s} /></div>
            </Panel>
            <Panel title="Target paces" aside={<Link to={link(base, "/planner")} className="text-accent hover:underline">Plan a workout →</Link>} bodyClass="p-0">
              <div className="p-1"><TargetPaces s={s} /></div>
            </Panel>
          </div>
          <RecentSessions s={s} />
        </div>
      )}
    </WithSummary>
  );
}

function RecentSessions({ s }: { s: Summary }) {
  const { base } = useScope();
  const recent = [...s.fitness.sessions].sort(byDateDesc).slice(0, 5);
  return (
    <Panel title="Recent sessions" aside={<Link to={link(base, "/sessions")} className="text-accent hover:underline">All sessions →</Link>} bodyClass="p-0">
      <ul className="divide-y divide-[var(--border)]">
        {recent.map((x) => (
          <li key={x.session_id}>
            <SessionLink date={x.date} period={x.period} className="flex items-center gap-4 px-4 py-2.5 hover:bg-hover">
              <span className="w-32 shrink-0 whitespace-nowrap text-[13px] font-medium tabular-nums">{x.date} <Muted>{x.period}</Muted></span>
              <span className="min-w-0 flex-1 truncate text-[13px]">{x.label ?? x.workout_type ?? "–"} <Muted>· {x.surface ?? ""}</Muted></span>
              <span className="hidden text-[13px] tabular-nums sm:inline">{pace(x.mean_pace_all_reps ?? x.mean_pace_s_per_km)}</span>
              <span className="w-16 text-right text-[13px] tabular-nums">{x.mean_lactate.toFixed(1)} <Muted>mmol</Muted></span>
              <FormBadge v={x.form_s_per_km} />
              <ChevronRight size={15} className="text-ink-3" />
            </SessionLink>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Day form vs. trend: positive = a better day than expected. */
function FormBadge({ v }: { v: number }) {
  const tone = v > 3 ? "text-good" : v < -3 ? "text-warn" : "text-ink-3";
  return <span className={`hidden w-24 text-right text-xs tabular-nums md:inline ${tone}`} title="Day form: how far the session sat from your trend (positive = better day)">{signedS(v)}</span>;
}

/** Links an analysis session (date + AM/PM) to its detail page, once the session list is loaded. */
function SessionLink({ date, period, className, children }: { date: string; period: string | null; className?: string; children: ReactNode }) {
  const { athleteId, base } = useScope();
  const { data } = useSessions(athleteId);
  const rec = data?.sessions.find((r) => r.date === date && r.period === period);
  if (!rec?.id) return <div className={className}>{children}</div>;
  return <Link to={link(base, `/sessions/${rec.id}`)} className={className}>{children}</Link>;
}

// ---------- Sessions ----------

function SessionList() {
  const { athleteId, base, canEdit } = useScope();
  const navigate = useNavigate();
  const { data, isLoading, error } = useSessions(athleteId);
  const { data: analysis } = useAnalysis(athleteId);
  const byId = analysisById(analysis?.summary?.fitness.sessions);
  const sessions = [...(data?.sessions ?? [])].sort(byDateDesc);
  return (
    <>
      <PageHeader
        title="Sessions"
        sub={data && `${sessions.length} sessions · click one for details and comparisons`}
        actions={canEdit && <Link to={link(base, "/sessions/new")} className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-110"><Plus size={15} /> Log session</Link>}
      />
      {analysis?.pending && <FitProgress pending={analysis.pending} shown={analysis.run} />}
      {isLoading && <Skeleton className="h-96" />}
      {error && <p className="text-warn">{(error as Error).message}</p>}
      {data && (sessions.length === 0 ? (
        <Empty>{canEdit ? <>No sessions yet. <Link to={link(base, "/sessions/new")} className="text-accent">Log the first one</Link>{base ? "." : ", or confirm a workout in the Telegram bot."}</> : "No sessions yet."}</Empty>
      ) : (
        <Panel bodyClass="p-0">
          <ul className="divide-y divide-[var(--border)] md:hidden">
            {sessions.map((r) => {
              const a = byId[analysisId(r)];
              return (
                <li key={r.id}>
                  <Link to={link(base, `/sessions/${r.id}`)} className="flex items-center gap-3 px-4 py-2.5 active:bg-hover">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium tabular-nums">{r.date} <Muted>{r.period}</Muted></span>
                      <span className="block truncate text-xs text-ink-3">{r.label ?? r.workout_type ?? "–"} · {r.surface ?? ""}</span>
                    </span>
                    <span className="text-right text-[13px] tabular-nums">
                      {pace(a ? a.mean_pace_all_reps ?? a.mean_pace_s_per_km : testedPace(r))}
                      <span className="block text-xs text-ink-3">{r.measurements.map((m) => m.mmol.toFixed(1)).join(" · ")} mmol</span>
                    </span>
                    <ChevronRight size={15} className="text-ink-3" />
                  </Link>
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block"><TableWrap>
            <table className="data">
              <thead>
                <tr>
                  <th>Date</th><th>Workout</th><th className="num">Reps</th><th>Segments: pace → lactate</th>
                  <th className="num">Avg pace</th><th className="num">Normalized @ 2.0</th><th className="num">Day form</th><th />
                </tr>
              </thead>
              <tbody>
                {sessions.map((r) => {
                  const a = byId[analysisId(r)];
                  return (
                    <tr key={r.id} className="link" onClick={() => navigate(link(base, `/sessions/${r.id}`))}>
                      <td className="whitespace-nowrap font-medium">{r.date} <Muted>{r.period}</Muted></td>
                      <td>{r.label ?? r.workout_type ?? "–"}<br /><Muted>{[r.surface, r.shoe].filter(Boolean).join(" · ")}</Muted></td>
                      <td className="num">{r.reps.length}</td>
                      <td className="tabular-nums">
                        {a ? a.segments.map((g) => <span key={g.to_rep} className="block whitespace-nowrap">{segmentText(g)}</span>)
                          : r.measurements.map((m) => <span key={m.after_rep} className="block">{m.after_rep}: {m.mmol.toFixed(1)}</span>)}
                      </td>
                      <td className="num">{a ? pace(a.mean_pace_all_reps ?? a.mean_pace_s_per_km) : pace(testedPace(r))}</td>
                      <td className="num">{a ? pace(a.normalized_pace["2.0"]) : <Muted>–</Muted>}</td>
                      <td className="num">{a ? <span className={a.form_s_per_km > 3 ? "text-good" : a.form_s_per_km < -3 ? "text-warn" : ""}>{signedS(a.form_s_per_km)}</span> : <Muted>–</Muted>}</td>
                      <td className="text-right">{r.source && r.source !== "import" && <Pill>{r.source}</Pill>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap></div>
          <Explain className="px-4 py-3" title="What the columns mean">
            <p>
              "Segments" splits the session at each measurement: reps since the previous measurement, their average pace and the
              lactate at the end (* = only the measured rep is known). "Avg pace" is over all reps when every segment is known, else
              over the measured reps. "Normalized" is the session converted to 2.0 mmol/L under standard conditions. "Day form" is
              how far the session sat from your trend that week (positive = a better day than expected). Sessions saved in the last
              minutes show their numbers once the analysis has updated.
            </p>
          </Explain>
        </Panel>
      ))}
    </>
  );
}

function SessionDetail() {
  const { id } = useParams();
  const { athleteId, base, canEdit } = useScope();
  const { data, isLoading } = useSessions(athleteId);
  const { data: analysis } = useAnalysis(athleteId);
  const [picked, setPicked] = useState<string | null>(null);
  if (isLoading) return <Skeleton className="h-96" />;
  const rec = data?.sessions.find((r) => r.id === id);
  if (!rec) return <Empty>This session doesn't exist (anymore). <Link className="text-accent" to={link(base, "/sessions")}>All sessions</Link></Empty>;
  const s = analysis?.summary ?? null;
  const a = s ? analysisById(s.fitness.sessions)[analysisId(rec)] : undefined;
  const recByAnalysis = (m: { date: string; period: string | null }) => {
    const r = data!.sessions.find((x) => x.date === m.date && x.period === m.period);
    return r?.id ? link(base, `/sessions/${r.id}`) : null;
  };
  return (
    <>
      <Link to={link(base, "/sessions")} className="mb-2 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft size={13} /> Sessions</Link>
      <PageHeader
        title={<>{rec.label ?? rec.workout_type ?? "Session"} <span className="font-normal text-ink-3">· {rec.date} {rec.period}</span></>}
        sub={[rec.surface, rec.temperature_c != null && `${rec.temperature_c}°C`, rec.humidity_pct != null && `${rec.humidity_pct}% humidity`, rec.shoe, rec.source && `via ${rec.source}`].filter(Boolean).join(" · ")}
        actions={canEdit && <Link to={link(base, `/sessions/${rec.id}/edit`)} className="inline-flex items-center gap-1.5 rounded-md border border-line bg-card px-3 py-1.5 text-[13px] font-medium hover:bg-hover"><Pencil size={14} /> Edit</Link>}
      />
      {analysis?.pending && <FitProgress pending={analysis.pending} shown={analysis.run} />}
      <div className="grid min-w-0 gap-4">
        <Panel>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
            <Stat label="Avg pace" value={pace(a ? a.mean_pace_all_reps ?? a.mean_pace_s_per_km : testedPace(rec))} sub={a?.pacing_change_s != null && Math.abs(a.pacing_change_s) >= 3 ? `${a.pacing_change_s < 0 ? "sped up" : "slowed"} by ${Math.round(Math.abs(a.pacing_change_s))} s` : `${rec.reps.length} reps`} />
            <Stat label="Lactate" value={<>{rec.measurements.map((m) => m.mmol.toFixed(1)).join(" · ")}<span className="text-sm font-normal text-ink-3"> mmol/L</span></>} sub={`after rep ${rec.measurements.map((m) => m.after_rep).join(", ")}`} />
            <Stat label="Normalized @ 2.0" value={a ? pace(a.normalized_pace["2.0"]) : "–"} sub="standard conditions" />
            <Stat label="Day form" value={a ? <span className={a.form_s_per_km > 3 ? "text-good" : a.form_s_per_km < -3 ? "text-warn" : ""}>{signedS(a.form_s_per_km)}</span> : "–"} sub="vs. your trend that week" />
          </div>
          {!a && <p className="mt-3 text-xs text-ink-3">{analysis?.pending ? "Not in the analysis yet: see the progress above." : s ? "Not in the analysis yet." : "No analysis yet."}</p>}
        </Panel>
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] [&>*]:min-w-0">
          <RepTable rec={rec} />
          {s && a ? <SessionCompare s={s} current={a} picked={picked} onPick={setPicked} linkTo={recByAnalysis} /> : null}
        </div>
        {rec.notes && <Panel title="Notes"><p className="whitespace-pre-wrap text-[13px] text-ink-2">{rec.notes}</p></Panel>}
      </div>
    </>
  );
}

function RepTable({ rec }: { rec: SessionRecord }) {
  const lactate = Object.fromEntries(rec.measurements.map((m) => [m.after_rep, m.mmol]));
  const anyHr = rec.reps.some((r) => r.heart_rate != null);
  return (
    <Panel title="Reps" aside={`${rec.reps.length} reps`} bodyClass="p-0" className="self-start">
      <TableWrap>
        <table className="data">
          <thead><tr><th>#</th><th className="num">Distance</th><th className="num">Time</th><th className="num">Pace</th><th className="num">Rest</th>{anyHr && <th className="num">HR</th>}<th className="num">Lactate</th></tr></thead>
          <tbody>
            {rec.reps.map((r) => {
              const p = r.distance_m && r.duration_s ? (r.duration_s / r.distance_m) * 1000 : null;
              const mmol = lactate[r.number];
              return (
                <tr key={r.number} className={mmol != null ? "bg-active" : ""}>
                  <td>{r.number}</td>
                  <td className="num">{r.distance_m != null ? `${r.distance_m} m` : "–"}</td>
                  <td className="num">{r.duration_s != null ? fmtTime(r.duration_s) : "–"}</td>
                  <td className="num font-medium">{p ? pace(p) : "–"}</td>
                  <td className="num"><Muted>{r.rest_s != null ? `${r.rest_s} s` : "–"}{r.rest_type && r.rest_type !== "Stand" ? ` ${r.rest_type.toLowerCase()}` : ""}</Muted></td>
                  {anyHr && <td className="num">{r.heart_rate ?? "–"}</td>}
                  <td className="num font-semibold">{mmol != null ? mmol.toFixed(1) : ""}</td>
                </tr>
              );
            })}
            {rec.reps.length === 0 && rec.measurements.map((m) => (
              <tr key={m.after_rep}><td>{m.after_rep}</td><td colSpan={anyHr ? 5 : 4} className="text-ink-3">only the measurement is stored</td><td className="num font-semibold">{m.mmol.toFixed(1)}</td></tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Panel>
  );
}

const fmtTime = (s: number) => {
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${r.toFixed(r % 1 ? 1 : 0).padStart(r % 1 ? 4 : 2, "0")}`;
};

// ---------- Insights ----------

const TABS = [
  ["factors", "Conditions"], ["curve", "Lactate curve"], ["shoes", "Shoes"], ["heart-rate", "Heart rate"],
  ["training", "Training"], ["quality", "Data quality"],
] as const;

function Insights() {
  const { tab } = useParams();
  const { base } = useScope();
  const current = tab === "cycles" ? "training" : TABS.find(([k]) => k === tab) ? tab : "factors"; // "cycles" was the old name
  return (
    <WithSummary title="Insights" sub="What the model learned from your data, and how sure it is.">
      {(s) => (
        <>
          <nav className="-mx-1 mb-5 flex gap-1 overflow-x-auto border-b border-line px-1">
            {TABS.map(([k, label]) => (
              <NavLink key={k} to={link(base, `/insights/${k}`)}
                className={({ isActive }) => `-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-[13px] ${isActive ? "border-accent font-medium text-ink" : "border-transparent text-ink-3 hover:text-ink"}`}>
                {label}
              </NavLink>
            ))}
          </nav>
          {current === "factors" && <Factors s={s} />}
          {current === "curve" && <Curve s={s} />}
          {current === "shoes" && <Panel bodyClass="p-1"><div className="p-3 pt-1"><Shoes s={s} /></div></Panel>}
          {current === "heart-rate" && <HeartRate s={s} />}
          {current === "training" && <TrainingTab s={s} />}
          {current === "quality" && <DataQuality s={s} />}
        </>
      )}
    </WithSummary>
  );
}
