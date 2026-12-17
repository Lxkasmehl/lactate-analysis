import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { Pencil, Trash2, UserPlus, Users } from "lucide-react";
import { useCallback, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api, type Analysis, type Correction } from "../api";
import { Plot } from "../components/Plot";
import { Button, Card, Check, ErrorText, Explain, Field, Input, Muted, Note, Panel, Pill, Section, Select, TableWrap } from "../components/ui";
import { kmh, mmss, pace, perUnit, signedS, unit } from "../format";
import { makeGroups, type GroupResult } from "../groups";
import { ENVIRONMENTS, plan, type Environment, type Pacing, type PlanOptions, type PlanRow } from "../planner";
import { CORRECTION_MIN_S } from "../report/Training";
import { rgba } from "../theme";
import type { Summary } from "../types";

export interface Band { median: number; lo95: number; hi95: number; lo80?: number; hi80?: number }
export interface CoachAthlete {
  id: string; name: string; managed: boolean; lastSession: string | null; sessions: number; headline: string | null;
  current: Record<string, Band> | null; comparisons: { label: string; median: number; verdict: string }[];
  hrAt2: number | null; analyzedAt: string | null;
}

const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(" ");

/** Full analyses (with the model draws) of several athletes, loaded in parallel and cached per athlete. */
export function useAnalyses(ids: string[]) {
  const results = useQueries({
    queries: ids.map((id) => ({ queryKey: ["analysis", id], queryFn: () => api<Analysis>(`/api/athletes/${id}/analysis`), staleTime: 60_000 })),
  });
  const summaries: Record<string, Summary> = {};
  const corrections: Record<string, Correction> = {};
  ids.forEach((id, i) => {
    const d = results[i].data;
    if (d?.summary) summaries[id] = d.summary;
    if (d?.correction) corrections[id] = d.correction;
  });
  return { summaries, corrections, loading: results.some((r) => r.isLoading) };
}

// ---------- athletes table ----------

type SortKey = "name" | "2.0" | "3.0" | "change" | "sessions" | "last";

/** All athletes side by side; click a row for their pages. */
export function AthleteTable({ athletes, highlight, actions }: { athletes: CoachAthlete[]; highlight?: Record<string, string>; actions?: (a: CoachAthlete) => ReactNode }) {
  const [sort, setSort] = useState<SortKey>("2.0");
  const value = (a: CoachAthlete): number | string => {
    if (sort === "name") return a.name.toLowerCase();
    if (sort === "2.0" || sort === "3.0") return a.current?.[sort]?.median ?? Infinity;
    if (sort === "change") return a.comparisons[0]?.median ?? Infinity;
    if (sort === "sessions") return -a.sessions;
    return a.lastSession ? -Date.parse(a.lastSession) : Infinity;
  };
  const rows = [...athletes].sort((a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0));
  const changeLabel = athletes.find((a) => a.comparisons[0])?.comparisons[0].label;
  const head = (k: SortKey, label: string, num = true) => (
    <th className={num ? "num" : undefined}>
      <button type="button" onClick={() => setSort(k)} className={cx("hover:text-ink", sort === k && "text-ink underline underline-offset-4")}>{label}</button>
    </th>
  );
  return (
    <TableWrap>
      <table className="data">
        <thead>
          <tr>
            {head("name", "Athlete", false)}
            {head("2.0", "Pace at 2.0")}
            {head("3.0", "Pace at 3.0")}
            {head("change", changeLabel ? `vs. ${changeLabel}` : "Change")}
            <th className="num">HR at 2.0</th>
            {head("sessions", "Sessions")}
            {head("last", "Last session")}
            {actions && <th aria-label="Actions" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => {
            const c = a.comparisons[0];
            const b2 = a.current?.["2.0"];
            return (
              <tr key={a.id}>
                <td>
                  <Link to={`/athletes/${a.id}`} className="font-medium hover:text-accent">
                    {highlight?.[a.id] && <span className="mr-1.5 inline-block size-2.5 rounded-full align-baseline" style={{ background: highlight[a.id] }} />}
                    {a.name}
                  </Link>
                  {a.managed && <span className="ml-2"><Pill>no account</Pill></span>}
                </td>
                <td className="num">{b2 ? <><span className="font-medium">{pace(b2.median)}</span><br /><Muted>{pace(b2.lo95)}–{pace(b2.hi95)}</Muted></> : <Muted>–</Muted>}</td>
                <td className="num">{a.current?.["3.0"] ? pace(a.current["3.0"].median) : <Muted>–</Muted>}</td>
                <td className={cx("num", c?.verdict === "faster" && "text-good", c?.verdict === "slower" && "text-warn")}>{c ? signedS(c.median) : <Muted>–</Muted>}</td>
                <td className="num">{a.hrAt2 != null ? `${Math.round(a.hrAt2)} bpm` : <Muted>–</Muted>}</td>
                <td className="num">{a.sessions}</td>
                <td className="num">{a.lastSession ?? <Muted>–</Muted>}</td>
                {actions && <td className="w-0 py-1">{actions(a)}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableWrap>
  );
}

// ---------- athletes without an account ----------

export function AddAthlete({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState("");
  const add = useMutation({
    mutationFn: () => api<{ athlete: { id: string } }>("/api/coaching/athletes", { method: "POST", json: { name, consent } }),
    onSuccess: () => { setName(""); setConsent(false); setError(""); onDone(); },
    onError: (e: Error) => setError(e.message),
  });
  const submit = (e: FormEvent) => { e.preventDefault(); add.mutate(); };
  return (
    <Section title="Athlete without an account">
      <Note>
        For athletes who don't want to use the app themselves: you keep their profile and enter their sessions (by hand or
        from their watch file); the analysis, planner and groups work as for everyone else. Only you can see it.
      </Note>
      <Card className="max-w-xl">
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="Name"><Input required maxLength={100} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Mia K." /></Field>
          <Check label="The athlete agreed that I store and analyze their training data (lactate, heart rate) in this app."
            checked={consent} onChange={(e) => setConsent(e.target.checked)} className="self-start pb-0" />
          <ErrorText>{error}</ErrorText>
          <div><Button type="submit" disabled={add.isPending || !consent || !name.trim()}><UserPlus size={14} /> Add athlete</Button></div>
        </form>
      </Card>
    </Section>
  );
}

/** Rename or delete a profile kept for an athlete without an account. */
export function ManagedActions({ a, onDone }: { a: CoachAthlete; onDone: () => void }) {
  const rename = useMutation({ mutationFn: (name: string) => api(`/api/coaching/athletes/${a.id}`, { method: "PUT", json: { name } }), onSuccess: onDone });
  const remove = useMutation({ mutationFn: () => api(`/api/coaching/athletes/${a.id}`, { method: "DELETE" }), onSuccess: onDone });
  return (
    <span className="flex gap-1">
      <Button variant="ghost" aria-label={`Rename ${a.name}`} onClick={() => { const n = prompt("Name", a.name)?.trim(); if (n) rename.mutate(n); }}><Pencil size={14} /></Button>
      <Button variant="ghost" aria-label={`Delete ${a.name}`}
        onClick={() => confirm(`Delete ${a.name} with all sessions and analyses? This can't be undone.`) && remove.mutate()}><Trash2 size={14} /></Button>
    </span>
  );
}

// ---------- compare ----------

// The app's validated categorical palette (slots 1-8), light and dark.
const SLOTS = {
  light: ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"],
  dark: ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"],
};
const MAX_COMPARE = 8;
const slotColor = (slot: number) => (document.documentElement.dataset.theme === "dark" ? SLOTS.dark : SLOTS.light)[slot];

export function Compare({ athletes }: { athletes: CoachAthlete[] }) {
  const analyzed = athletes.filter((a) => a.current);
  // Each athlete keeps the color slot they got when picked, whatever else is added or removed.
  const [slots, setSlots] = useState<Record<string, number>>(() =>
    Object.fromEntries([...analyzed].sort((a, b) => (a.current!["2.0"]?.median ?? 0) - (b.current!["2.0"]?.median ?? 0))
      .slice(0, 4).map((a, i) => [a.id, i])));
  const [level, setLevel] = useState<"2.0" | "3.0">("2.0");
  const picked = Object.keys(slots);
  const { summaries, loading } = useAnalyses(picked);
  const toggle = (id: string) => setSlots((s) => {
    if (id in s) { const { [id]: _, ...rest } = s; return rest; }
    const used = new Set(Object.values(s));
    const free = Array.from({ length: MAX_COMPARE }, (_, i) => i).find((i) => !used.has(i));
    return free == null ? s : { ...s, [id]: free };
  });
  const names = Object.fromEntries(athletes.map((a) => [a.id, a.name]));
  const build = useCallback((c: { card: string }) => {
    const data = picked.filter((id) => summaries[id]).flatMap((id) => {
      const weeks = summaries[id].fitness.trend[level] ?? [];
      const color = slotColor(slots[id]);
      const x = weeks.map((w) => w.week_start);
      return [
        { x: [...x, ...[...x].reverse()], y: [...weeks.map((w) => w.hi80), ...weeks.map((w) => w.lo80).reverse()], fill: "toself" as const,
          fillcolor: rgba(color, 0.1), line: { width: 0 }, hoverinfo: "skip" as const, showlegend: false, legendgroup: id, type: "scatter" as const },
        { x, y: weeks.map((w) => w.median), type: "scatter" as const, mode: "lines" as const, name: names[id], legendgroup: id,
          line: { color, width: 2 }, customdata: weeks.map((w) => pace(w.median)) as unknown as number[],
          hovertemplate: `${names[id]}: %{customdata}<extra></extra>` },
      ];
    });
    const ys = picked.flatMap((id) => (summaries[id]?.fitness.trend[level] ?? []).flatMap((w) => [w.lo80, w.hi80]));
    // Ticks on whole 5 (or 10) seconds per display unit.
    const lo = perUnit(Math.min(...ys)), hi = perUnit(Math.max(...ys));
    const step = hi - lo > 40 ? 10 : 5;
    const ticks: number[] = [];
    for (let t = Math.ceil(lo / step) * step; ys.length && t <= hi; t += step) ticks.push(t / perUnit(1));
    return {
      data, layout: {
        margin: { l: 64, r: 16, t: 12, b: 40 }, hovermode: "x unified" as const, legend: { orientation: "h" as const, y: -0.15 },
        hoverlabel: { bgcolor: c.card },
        yaxis: { autorange: "reversed" as const, tickvals: ticks, ticktext: ticks.map((t) => mmss(perUnit(t))), title: { text: `Pace at ${level} mmol/L (/${unit()})` } },
      },
    };
  }, [picked.join(","), summaries, level, slots]); // eslint-disable-line react-hooks/exhaustive-deps
  const highlight = Object.fromEntries(picked.map((id) => [id, slotColor(slots[id])]));
  if (!analyzed.length) return <Note>Comparisons appear once athletes have an analysis.</Note>;
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-1.5">
        {analyzed.map((a) => {
          const on = a.id in slots;
          return (
            <button key={a.id} type="button" onClick={() => toggle(a.id)} aria-pressed={on}
              disabled={!on && picked.length >= MAX_COMPARE}
              className={cx("flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[13px] disabled:opacity-40",
                on ? "border-ink-3 bg-card text-ink" : "border-line text-ink-3 hover:text-ink")}>
              <span className="inline-block size-2.5 rounded-full" style={{ background: on ? slotColor(slots[a.id]) : "var(--grid)" }} />{a.name}
            </button>
          );
        })}
        <span className="flex-1" />
        <div className="flex gap-1">
          {(["2.0", "3.0"] as const).map((l) => (
            <button key={l} type="button" onClick={() => setLevel(l)}
              className={cx("rounded-md border px-2.5 py-1 text-[13px]", level === l ? "border-accent bg-active font-medium" : "border-line text-ink-2 hover:bg-hover")}>{l} mmol/L</button>
          ))}
        </div>
      </div>
      <Panel title="Fitness trend side by side" aside={`pace at ${level} mmol/L, standard conditions · shaded: 80% range`} bodyClass="p-2">
        {picked.length === 0 ? <p className="p-4 text-sm text-ink-3">Pick athletes above (up to {MAX_COMPARE}).</p>
          : loading && !Object.keys(summaries).length ? <p className="p-4 text-sm text-ink-3">Loading…</p>
          : <Plot build={build} height={400} label={`Pace at ${level} mmol/L over time for the picked athletes`} />}
      </Panel>
      <AthleteTable athletes={athletes.filter((a) => a.id in slots)} highlight={highlight} />
      <Explain title="How to read the comparison">
        <p>Each line is an athlete's trend: the pace at which they would reach {level} mmol/L under standard conditions (track, mild weather, typical reps). Faster is up. The shaded band is the model's 80% range; where two bands overlap, the difference isn't clear yet.</p>
        <p>Each athlete's own data decides their curve, so athletes with few sessions have wide bands. Up to {MAX_COMPARE} at a time.</p>
      </Explain>
    </div>
  );
}

// ---------- session planner for the group ----------

const num = (v: string) => { const n = parseFloat(v.replace(",", ".")); return Number.isFinite(n) ? n : null; };
const EXAMPLES = ["3x10min/60s", "5x1000m/60s", "4x1600m/60s + 4x400m/30s", "2x3km/90s"];
type Split = "own" | "auto" | string;

/** One session for the whole group: everyone's own plan, or groups that can run together at a shared pace. */
export function SessionPlan({ athletes }: { athletes: CoachAthlete[] }) {
  const analyzed = athletes.filter((a) => a.current);
  const [chosen, setChosen] = useState<Set<string>>(() => new Set(analyzed.map((a) => a.id)));
  const [form, setForm] = useState({ workout: "5x1000m/60s", lactate: "2.5", env: "Track" as Environment, incline: "1", temperature: "12",
    humidity: "", jogRest: false, afternoon: false, secondSession: false, pacing: "even" as Pacing, tolerance: "0.3", split: "auto" as Split });
  const [applyBreaks, setApplyBreaks] = useState(true);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const ids = analyzed.filter((a) => chosen.has(a.id)).map((a) => a.id);
  const { summaries, corrections, loading } = useAnalyses(ids);
  const names = Object.fromEntries(athletes.map((a) => [a.id, a.name]));
  const treadmill = form.env === "Treadmill";
  const indoor = treadmill || form.env === "Indoor track";
  // Same rule as the planner: the cautious end of the estimated loss around a break.
  const offsets: Record<string, number> = {};
  for (const id of ids) { const c = corrections[id]; if (applyBreaks && c && c.hi_s >= CORRECTION_MIN_S) offsets[id] = c.hi_s; }
  const withBreak = ids.filter((id) => { const c = corrections[id]; return c && c.hi_s >= CORRECTION_MIN_S; });

  const result = useMemo((): { own: OwnPlan[] } | { groups: GroupResult } | { error: string } | null => {
    const ready = ids.filter((id) => summaries[id]);
    if (!ready.length) return null;
    const lactate = num(form.lactate) ?? 2;
    if (lactate < 1.3 || lactate > 6) return { error: "Pick a target lactate between about 1.3 and 6 mmol/L." };
    const opts: PlanOptions = { workout: form.workout, lactate, env: form.env, incline: num(form.incline) ?? 0,
      temperature: num(form.temperature) ?? 15, humidity: num(form.humidity), jogRest: form.jogRest, secondSession: form.secondSession,
      afternoon: form.afternoon, shoe: "", pacing: "even" };
    try {
      if (form.split === "own") {
        return { own: ready.map((id) => {
          const s = summaries[id];
          return { id, name: names[id], offset: offsets[id] ?? 0,
            rows: plan(s.fitness.planner, s.heart_rate?.planner ?? null, { ...opts, pacing: form.pacing, offsetS: offsets[id] ?? 0 }) };
        }).sort((a, b) => avg(a.rows.map((r) => r.planned)) - avg(b.rows.map((r) => r.planned))) };
      }
      return { groups: makeGroups(ready.map((id) => ({ id, name: names[id], planner: summaries[id].fitness.planner, offsetS: offsets[id] ?? 0 })), opts,
        num(form.tolerance) ?? 0.3, form.split === "auto" ? undefined : parseInt(form.split, 10)) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [ids.join(","), summaries, form, JSON.stringify(offsets)]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!analyzed.length) return <Note>The session planner works once athletes have an analysis.</Note>;
  const chip = (on: boolean) => cx("flex-1 rounded-md border py-1.5 text-[13px]", on ? "border-accent bg-active font-medium text-ink" : "border-line text-ink-2 hover:bg-hover");
  return (
    <div className="grid items-start gap-4 lg:grid-cols-[320px_1fr]">
      <Panel title="Session" className="lg:sticky lg:top-6">
        <div className="grid grid-cols-2 gap-x-3 gap-y-3">
          <Field label="Workout" className="col-span-2">
            <Input value={form.workout} onChange={(e) => set("workout", e.target.value)} spellCheck={false} autoComplete="off" className="font-mono text-[13px]" />
          </Field>
          <div className="col-span-2 -mt-1 flex flex-wrap gap-1">
            {EXAMPLES.map((w) => (
              <button key={w} type="button" onClick={() => set("workout", w)}
                className={cx("rounded border px-1.5 py-0.5 font-mono text-[11px]", form.workout === w ? "border-accent text-accent" : "border-line text-ink-3 hover:text-ink")}>{w}</button>
            ))}
          </div>
          <Field label="Target lactate (mmol/L)" className="col-span-2">
            <div className="flex gap-1">
              {["2.0", "2.5", "3.0", "3.5"].map((v) => (
                <button key={v} type="button" onClick={() => set("lactate", v)} className={cx(chip(form.lactate === v), "min-w-10 tabular-nums")}>{v}</button>
              ))}
              <Input type="number" step="0.1" value={form.lactate} onChange={(e) => set("lactate", e.target.value)} className="!w-16 shrink-0" aria-label="Other target lactate" />
            </div>
          </Field>
          <Field label="Where" className={treadmill || indoor ? undefined : "col-span-2"}>
            <Select value={form.env} onChange={(e) => set("env", e.target.value as Environment)}>{ENVIRONMENTS.map((e) => <option key={e}>{e}</option>)}</Select>
          </Field>
          {treadmill && (
            <Field label="Incline (%)">
              <Input type="number" step="0.5" min="0" max="10" value={form.incline} onChange={(e) => set("incline", e.target.value)} />
            </Field>
          )}
          {!indoor && (
            <>
              <Field label="Temperature (°C)">
                <Input type="number" step="1" value={form.temperature} onChange={(e) => set("temperature", e.target.value)} />
              </Field>
              <Field label="Humidity (%)">
                <Input type="number" step="5" min="0" max="100" placeholder="optional" value={form.humidity} onChange={(e) => set("humidity", e.target.value)} />
              </Field>
            </>
          )}
          <Check className="col-span-2 self-start pb-0" label="Jogging rest" checked={form.jogRest} onChange={(e) => set("jogRest", e.target.checked)} />
          <Field label="Time of day" className="col-span-2">
            <div className="flex gap-1">
              {([[false, "Morning"], [true, "Afternoon / evening"]] as const).map(([v, l]) => (
                <button key={l} type="button" onClick={() => setForm((f) => ({ ...f, afternoon: v, secondSession: v ? f.secondSession : false }))}
                  className={chip((form.afternoon || form.secondSession) === v)}>{l}</button>
              ))}
            </div>
          </Field>
          <Check className="col-span-2 self-start pb-0" label="Second session today (hard session this morning)" checked={form.secondSession}
            onChange={(e) => setForm((f) => ({ ...f, secondSession: e.target.checked, afternoon: e.target.checked || f.afternoon }))} />
        </div>
        <div className="mt-4 grid grid-cols-2 gap-x-3 gap-y-3 border-t border-line pt-3">
          <Field label="Run" className="col-span-2">
            <Select value={form.split} onChange={(e) => set("split", e.target.value)}>
              <option value="own">Everyone at their own pace</option>
              <option value="auto">In groups: as few as fit</option>
              {[1, 2, 3, 4, 5].map((k) => <option key={k} value={String(k)}>In exactly {k} group{k > 1 ? "s" : ""}</option>)}
            </Select>
          </Field>
          {form.split === "own" ? (
            <Field label="Pacing" className="col-span-2">
              <div className="flex gap-1">
                {([["build", "Build up"], ["even", "Even lactate"]] as const).map(([v, l]) => (
                  <button key={v} type="button" onClick={() => set("pacing", v)} className={chip(form.pacing === v)}>{l}</button>
                ))}
              </div>
            </Field>
          ) : (
            <Field label="Allowed off target" className="col-span-2">
              <Select value={form.tolerance} onChange={(e) => set("tolerance", e.target.value)}>
                {["0.2", "0.3", "0.5", "0.8"].map((t) => <option key={t} value={t}>± {t} mmol/L</option>)}
              </Select>
            </Field>
          )}
          {withBreak.length > 0 && (
            <Check className="col-span-2 self-start pb-0" checked={applyBreaks} onChange={(e) => setApplyBreaks(e.target.checked)}
              label={`Allow for recent breaks (${withBreak.map((id) => names[id]).join(", ")})`} />
          )}
        </div>
        <div className="mt-4 border-t border-line pt-3">
          <div className="mb-1.5 flex items-center justify-between text-xs text-ink-2">
            <span>Who's running ({ids.length})</span>
            <button type="button" className="text-accent hover:underline" onClick={() => setChosen(ids.length === analyzed.length ? new Set() : new Set(analyzed.map((a) => a.id)))}>
              {ids.length === analyzed.length ? "None" : "All"}
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {analyzed.map((a) => (
              <button key={a.id} type="button" onClick={() => setChosen((s) => { const n = new Set(s); if (n.has(a.id)) n.delete(a.id); else n.add(a.id); return n; })}
                className={cx("rounded-full border px-2 py-0.5 text-[12.5px]", chosen.has(a.id) ? "border-accent bg-active text-ink" : "border-line text-ink-3")}>{a.name}</button>
            ))}
          </div>
        </div>
      </Panel>
      <div className="min-w-0">
        {!result ? <Panel><p className="text-sm text-ink-3">{loading ? "Loading the athletes' models…" : "Pick who's running."}</p></Panel>
          : "error" in result ? <Panel><p className="text-sm text-warn">{result.error}</p></Panel>
          : "own" in result ? <OwnPlans plans={result.own} treadmill={treadmill} incline={num(form.incline) ?? 0} />
          : <GroupCards r={result.groups} treadmill={treadmill} offsets={offsets} />}
        <Explain className="mt-4" title="How the session planner works">
          <p>
            Describe the session once; for every athlete the planner works out, from their own data, the pace at which they would
            reach the target lactate under these conditions, the same way as each athlete's own Planner (shoes aside: everyone's typical shoe).
          </p>
          <p>
            <strong>Everyone at their own pace</strong> gives each athlete their plan per rep. <strong>In groups</strong> splits the athletes
            along their own pace into groups that run one shared pace, set so that the member furthest from the target is as close as possible.
            "As few as fit" makes the fewest groups in which nobody is expected more than the allowed amount off target; with "exactly", the
            split keeps the worst deviation smallest. In groups every rep aims at the target (no build-up), and lactate is the highest
            value over the reps.
          </p>
          <p>Ranges are the model's 80% range: a wide range means few or scattered sessions. Recent breaks count as in the Planner: the cautious end of the estimated loss.</p>
        </Explain>
      </div>
    </div>
  );
}

interface OwnPlan { id: string; name: string; offset: number; rows: PlanRow[] }
const avg = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;

function OwnPlans({ plans, treadmill, incline }: { plans: OwnPlan[]; treadmill: boolean; incline: number }) {
  const reps = plans[0]?.rows.length ?? 0;
  const varies = plans.some((p) => Math.max(...p.rows.map((r) => r.planned)) - Math.min(...p.rows.map((r) => r.planned)) >= 1);
  return (
    <Panel title="Everyone at their own pace" aside={treadmill ? `treadmill at ${incline}%` : undefined} bodyClass="p-0">
      <TableWrap>
        <table className="data">
          <thead>
            <tr>
              <th>Athlete</th><th className="num">Pace{varies && reps > 1 && !treadmill ? " · per rep" : ""}</th>
              {treadmill && <th className="num">km/h{varies && reps > 1 ? " · per rep" : ""}</th>}
              <th className="num">Lactate, last rep</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => {
              const a = avg(p.rows.map((r) => r.planned));
              const last = p.rows[p.rows.length - 1].lactate;
              return (
                <tr key={p.id}>
                  <td>
                    <Link to={`/athletes/${p.id}/planner`} className="hover:text-accent">{p.name}</Link>
                    {p.offset > 0 && <span className="ml-1.5"><Pill>break +{Math.round(perUnit(p.offset))} s</Pill></span>}
                  </td>
                  <td className="num">
                    <span className="font-medium">{pace(a)}</span>
                    {varies && reps > 1 && !treadmill && <><br /><Muted>{p.rows.map((r) => mmss(perUnit(r.planned))).join(" · ")}</Muted></>}
                  </td>
                  {treadmill && (
                    <td className="num">
                      <span className="font-medium">{kmh(a)}</span>
                      {varies && reps > 1 && <><br /><Muted>{p.rows.map((r) => kmh(r.planned)).join(" · ")}</Muted></>}
                    </td>
                  )}
                  <td className="num">{last.med.toFixed(1)}<br /><Muted>{last.lo.toFixed(1)}–{last.hi.toFixed(1)}</Muted></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableWrap>
    </Panel>
  );
}

function GroupCards({ r, treadmill, offsets }: { r: GroupResult; treadmill: boolean; offsets: Record<string, number> }) {
  const reps = r.reps.length;
  return (
    <div className="grid gap-3">
      {r.groups.map((g, i) => {
        const even = Math.max(...g.paces) - Math.min(...g.paces) < 1;
        return (
          <Panel key={i} title={`Group ${i + 1}`} aside={<span className="inline-flex items-center gap-1"><Users size={13} /> {g.members.length}</span>} bodyClass="p-0">
            <div className="flex flex-wrap items-end gap-x-8 gap-y-1 px-4 pt-3 pb-2">
              <div>
                <div className="text-xs text-ink-3">Shared pace{reps > 1 && !even ? " (average)" : ""}</div>
                <div className="text-xl font-semibold tabular-nums">{pace(g.avgPace)}{treadmill && <span className="ml-2 text-sm font-normal text-ink-2">{kmh(g.avgPace)} km/h</span>}</div>
              </div>
              {reps > 1 && !even && <div className="text-xs text-ink-3 tabular-nums">per rep: {g.paces.map((p) => treadmill ? kmh(p) : mmss(perUnit(p))).join(" · ")}</div>}
              <div className={cx("text-xs", g.worst > r.tolerance ? "text-warn" : "text-ink-3")}>
                furthest off target: ± {g.worst.toFixed(1)} mmol/L{g.worst > r.tolerance ? ` (more than ± ${r.tolerance})` : ""}
              </div>
            </div>
            <TableWrap>
              <table className="data">
                <thead><tr><th>Athlete</th><th className="num">Own pace</th><th className="num">Lactate at the shared pace</th></tr></thead>
                <tbody>
                  {g.members.map((m) => {
                    const off = m.peak.med - r.target;
                    return (
                      <tr key={m.id}>
                        <td>
                          <Link to={`/athletes/${m.id}/planner`} className="hover:text-accent">{m.name}</Link>
                          {offsets[m.id] > 0 && <span className="ml-1.5"><Pill>break +{Math.round(perUnit(offsets[m.id]))} s</Pill></span>}
                        </td>
                        <td className="num">{pace(m.ownPace)}</td>
                        <td className="num">
                          <span className={cx("font-medium", Math.abs(off) > r.tolerance && "text-warn")}>{m.peak.med.toFixed(1)}</span>
                          <Muted> ({Math.abs(off) < 0.05 ? "±0.0" : `${off > 0 ? "+" : ""}${off.toFixed(1)}`})</Muted><br /><Muted>{m.peak.lo.toFixed(1)}–{m.peak.hi.toFixed(1)}</Muted>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </TableWrap>
          </Panel>
        );
      })}
    </div>
  );
}

export function useCoachInvalidate() {
  const qc = useQueryClient();
  return () => {
    for (const key of ["links", "athletes", "overview"]) qc.invalidateQueries({ queryKey: [key] });
  };
}
