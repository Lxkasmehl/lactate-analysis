// Training between lactate measurements: breaks and easy-only stretches (entered or found in watch data), seasons,
// running per week, and the correction of the fitness trend since the last measurement.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2, Watch } from "lucide-react";
import { useState, type FormEvent } from "react";
import type { Data, Layout } from "plotly.js-dist-min";
import { api, type Correction, type PhaseRef } from "../api";
import { useScope } from "../data";
import { perUnit, sPer } from "../format";
import { rgba, type chartColors } from "../theme";
import type { Summary } from "../types";
import { Button, ErrorText, Field, Input, Muted, Panel, Select, TableWrap } from "../components/ui";
import { Plot } from "../components/Plot";
import { Cycles } from "./Sections";

type C = ReturnType<typeof chartColors>;
export interface Phase extends PhaseRef { id: string }
interface Week { week_start: string; km: number; minutes: number; runs: number; workouts: number; efficiency: number | null }
interface Cycle { id: string; label: string; start_date: string; end_date: string | null }

const KIND_LABEL = { break: "Break (no running)", easy: "Easy running only (no workouts)" } as const;
const thisYear = new Date().getFullYear();
/** "5 Dec", with the year when it isn't this year: "9 May 2024". */
const day = (iso: string) => {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString(undefined, d.getFullYear() === thisYear ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", year: "numeric" });
};
const isoToday = () => new Date().toLocaleDateString("en-CA");
const addDays = (iso: string, n: number) => {
  const d = new Date(`${iso}T12:00:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA");
};
const span = (p: PhaseRef) => (p.end_date ? `${day(p.start_date)} to ${day(p.end_date)}` : `since ${day(p.start_date)}`);
/** s/km in the user's unit, one decimal under 10. */
const sec = (s: number) => { const v = perUnit(s); return v < 9.95 ? v.toFixed(1) : v.toFixed(0); };

/** Below this (s/km, cautious end) the correction isn't worth mentioning. */
export const CORRECTION_MIN_S = 1;

export function correctionReason(c: Correction): string {
  const parts = c.phases.map((p) => `${p.kind === "break" ? "a break" : "easy running only"} ${span(p)}`);
  return parts.join(", ");
}

/** "Since your last measurement on 18 Nov: about 2 s/km slower (80%: 1 to 4), because of a break 6 Dec to 13 Dec." */
export function CorrectionNote({ c, applied, onToggle }: { c: Correction; applied?: boolean; onToggle?: (v: boolean) => void }) {
  const reason = correctionReason(c);
  const { canEdit, name, managed } = useScope();
  const whose = canEdit && !managed ? "your" : name ? `${name}'s` : "the athlete's";
  return (
    <div role="note" className="rounded-lg border border-[var(--series-2)]/40 bg-card px-4 py-3 text-[13px]">
      <p>
        <span className="font-medium">
          {c.since === c.last_measurement ? `Since ${whose} last measurement on ${day(c.since)}` : `Compared with before the break (measured ${day(c.since)})`}:
          about {sec(c.median_s)} {sPer()} slower
        </span>{" "}
        <span className="text-ink-2">(80%: {sec(c.lo_s)} to {sec(c.hi_s)}){reason && `, because of ${reason}`}.</span>
      </p>
      <p className="mt-1 text-xs text-ink-3">
        Estimated from {c.basis === "watch" ? `${whose} watch data (found automatically)` : canEdit ? "what you entered" : "what the athlete entered"} with typical detraining rates: a break
        costs fitness, easy running alone brings only part of it back, workouts bring it back within a few weeks.
        {onToggle && <> The paces {applied ? `use the cautious end (${sec(c.hi_s)} ${sPer()} slower)` : "ignore it"}.</>}
      </p>
      {onToggle && (
        <label className="mt-2 flex items-center gap-2 text-xs text-ink-2">
          <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={applied} onChange={(e) => onToggle(e.target.checked)} />
          Account for it in the paces
        </label>
      )}
    </div>
  );
}

export function useTraining(athleteId: string) {
  return useQuery({
    queryKey: ["training", athleteId],
    queryFn: () => api<{ phases: Phase[]; weeks: Week[] }>(`/api/athletes/${athleteId}/training`),
  });
}

function weeklyChart(weeks: Week[], phases: Phase[], c: C, key: "km" | "efficiency"): { data: Data[]; layout: Partial<Layout> } {
  const shown = weeks.filter((w) => key === "km" || w.efficiency != null);
  const from = weeks[0]?.week_start ?? isoToday();
  const to = addDays(isoToday(), 3);
  // Only phases in the shown weeks, so old ones don't stretch the axis
  const shapes = phases.filter((p) => (p.end_date ?? to) >= from).map((p) => ({
    type: "rect" as const, xref: "x" as const, yref: "paper" as const, x0: p.start_date < from ? from : p.start_date, x1: p.end_date ?? isoToday(),
    y0: 0, y1: 1, line: { width: 0 }, fillcolor: rgba(c.s2, p.kind === "break" ? 0.18 : 0.08), layer: "below" as const,
  }));
  const data: Data[] = key === "km"
    ? [{ type: "bar", x: shown.map((w) => w.week_start), y: shown.map((w) => w.km), marker: { color: c.s1 }, name: "km per week",
        customdata: shown.map((w) => w.workouts), hovertemplate: "Week of %{x}<br>%{y:.0f} km · workouts: %{customdata}<extra></extra>" }]
    : [{ type: "scatter", mode: "lines+markers", x: shown.map((w) => w.week_start), y: shown.map((w) => w.efficiency), name: "Easy-run efficiency",
        line: { color: c.s1, width: 2 }, marker: { color: c.s1, size: 6 }, hovertemplate: "Week of %{x}<br>%{y:.2f} m per heartbeat<extra></extra>" }];
  return {
    data,
    layout: {
      margin: { l: 48, r: 12, t: 8, b: 32 }, showlegend: false, shapes, bargap: 0.15,
      xaxis: { type: "date", range: [addDays(from, -4), to] }, yaxis: { title: { text: key === "km" ? "km per week" : "m per heartbeat" }, rangemode: key === "km" ? "tozero" : "normal" },
    },
  };
}

export function TrainingTab({ s }: { s: Summary }) {
  const { athleteId, canEdit, name, managed } = useScope();
  const self = canEdit && !managed; // the athlete looking at their own data
  const { data, isLoading } = useTraining(athleteId);
  const phases = data?.phases ?? [];
  const weeks = data?.weeks ?? [];
  const recent = weeks.slice(-78); // about a year and a half
  const watch = weeks.length > 0;
  const who = name ?? "This athlete";
  return (
    <div className="grid gap-4 [&>*]:min-w-0">
      {!self && !isLoading && (
        <div role="note" className="flex gap-2 rounded-lg border border-line bg-card px-4 py-3 text-[13px] text-ink-2">
          <Watch size={15} className="mt-0.5 shrink-0 text-ink-3" />
          {managed
            ? <span><span className="font-medium text-ink">{who} has no account and no watch connection:</span> only breaks you enter below count. Without them, the paces after a break are likely too fast.</span>
            : watch
            ? <span><span className="font-medium text-ink">{who}'s watch is connected:</span> breaks and weeks without workouts are found automatically, so the planner adjusts after a break without anything entered. Athletes without a watch connection enter breaks by hand, so theirs may be missing.</span>
            : <span><span className="font-medium text-ink">No watch connection for {who}:</span> only breaks the athlete entered count. If you know about a break that isn't listed, the paces after it are likely too fast; ask them to enter it.</span>}
        </div>
      )}
      {recent.length > 0 && (
        <div className="grid gap-4 xl:grid-cols-2 [&>*]:min-w-0">
          <Panel title="Running per week" aside={<span className="inline-flex items-center gap-1"><Watch size={13} /> from {self ? "your" : "the"} watch · shaded: breaks, easy only</span>} bodyClass="p-2">
            <Plot label="Kilometers per week" height={260} build={(c) => weeklyChart(recent, phases, c, "km")} />
          </Panel>
          <Panel title="Easy-run efficiency" aside="meters per heartbeat, runs of 5 km or more" bodyClass="p-2">
            <Plot label="Easy-run efficiency per week" height={260} build={(c) => weeklyChart(recent, phases, c, "efficiency")} />
            <p className="px-2 pb-1 text-xs text-ink-3">
              Drops after a break and comes back as fitness returns. Heat and wrist heart rate add noise, so it's a hint, not a measurement.
            </p>
          </Panel>
        </div>
      )}
      <PhasesPanel phases={phases} canEdit={canEdit} loading={isLoading} />
      <SeasonsPanel canEdit={canEdit} />
      <Panel title="Fitness per season" bodyClass="p-1"><div className="p-3 pt-1"><Cycles s={s} /></div></Panel>
    </div>
  );
}

function PhaseForm({ initial, onDone }: { initial?: Phase; onDone: () => void }) {
  const { athleteId } = useScope();
  const qc = useQueryClient();
  const [f, setF] = useState({ kind: initial?.kind ?? "break", start_date: initial?.start_date ?? "", end_date: initial?.end_date ?? "", note: initial?.note ?? "" });
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: () => api(initial ? `/api/athletes/${athleteId}/phases/${initial.id}` : `/api/athletes/${athleteId}/phases`,
      { method: initial ? "PUT" : "POST", json: { ...f, end_date: f.end_date || null } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["training", athleteId] });
      qc.invalidateQueries({ queryKey: ["analysis", athleteId] });
      onDone();
    },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); setError(""); save.mutate(); }} className="grid gap-3 rounded-lg border border-line bg-page/60 p-3 sm:grid-cols-[11rem_9.5rem_9.5rem_minmax(0,1fr)]">
      <Field label="What">
        <Select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Phase["kind"] })}>
          <option value="break">{KIND_LABEL.break}</option>
          <option value="easy">{KIND_LABEL.easy}</option>
        </Select>
      </Field>
      <Field label="From"><Input type="date" required value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
      <Field label="To (empty = still going)"><Input type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
      <Field label="Note (optional)"><Input value={f.note} maxLength={300} placeholder="e.g. flu, calf strain, holiday" onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-4">
        <Button type="submit" disabled={save.isPending}>{initial ? "Save" : "Add"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <ErrorText>{error}</ErrorText>
      </div>
    </form>
  );
}

function PhasesPanel({ phases, canEdit, loading }: { phases: Phase[]; canEdit: boolean; loading: boolean }) {
  const { athleteId } = useScope();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/athletes/${athleteId}/phases/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["training", athleteId] });
      qc.invalidateQueries({ queryKey: ["analysis", athleteId] });
    },
  });
  const [showOld, setShowOld] = useState(false);
  const sorted = [...phases].sort((a, b) => b.start_date.localeCompare(a.start_date));
  const cutoff = addDays(isoToday(), -365);
  const older = sorted.filter((p) => (p.end_date ?? "9999") < cutoff);
  const shown = showOld ? sorted : sorted.filter((p) => !older.includes(p));
  return (
    <Panel title="Breaks and easy running" aside="the planner accounts for them">
      <p className="mb-3 max-w-[78ch] text-[13px] text-ink-2">
        Lactate measurements rarely happen right after a break, so the app can't see one in the lactate data. Tell it here: a
        break is time without running (injury, illness, off-season); easy running only means running without workouts, e.g.
        the base weeks after a break. Less volume with workouts doesn't need an entry.
        {phases.some((p) => p.source !== "manual") && " Entries with a watch icon were found in the watch data (3 or more days without running, and weeks without a workout after a break); an own entry wins where they overlap."}
      </p>
      {canEdit && editing === "new" && <div className="mb-3"><PhaseForm onDone={() => setEditing(null)} /></div>}
      {loading ? null : shown.length === 0 && older.length === 0 ? <p className="text-[13px] text-ink-3">Nothing entered.</p> : (
        <ul className="divide-y divide-line">
          {shown.map((p) => (
            <li key={p.id} className="py-2">
              {editing === p.id ? <PhaseForm initial={p} onDone={() => setEditing(null)} /> : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
                  <span className={p.kind === "break" ? "font-medium" : ""}>{KIND_LABEL[p.kind]}</span>
                  <span className="tabular-nums text-ink-2">{span(p)}</span>
                  {p.note && <Muted>{p.note}</Muted>}
                  {p.source !== "manual" && <span className="inline-flex items-center gap-1 text-xs text-ink-3"><Watch size={12} /> from watch data</span>}
                  <span className="flex-1" />
                  {canEdit && p.source === "manual" && (
                    <>
                      <button className="text-ink-3 hover:text-ink" aria-label="Edit" onClick={() => setEditing(p.id)}><Pencil size={14} /></button>
                      <button className="text-ink-3 hover:text-warn" aria-label="Delete" onClick={() => confirm("Delete this entry?") && remove.mutate(p.id)}><Trash2 size={14} /></button>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
          {older.length > 0 && (
            <li className="py-2">
              <button className="text-[13px] text-accent hover:underline" onClick={() => setShowOld(!showOld)}>
                {showOld ? "Hide older entries" : `Show ${older.length} older ${older.length === 1 ? "entry" : "entries"} (more than a year ago)`}
              </button>
            </li>
          )}
        </ul>
      )}
      {canEdit && editing !== "new" && <Button variant="ghost" className="mt-3" onClick={() => setEditing("new")}><Plus size={14} /> Add a break or easy running</Button>}
    </Panel>
  );
}

function CycleForm({ initial, onDone }: { initial?: Cycle; onDone: () => void }) {
  const { athleteId } = useScope();
  const qc = useQueryClient();
  const [f, setF] = useState({ label: initial?.label ?? "", start_date: initial?.start_date ?? "", end_date: initial?.end_date ?? "" });
  const [error, setError] = useState("");
  const save = useMutation({
    mutationFn: () => api(initial ? `/api/athletes/${athleteId}/cycles/${initial.id}` : `/api/athletes/${athleteId}/cycles`,
      { method: initial ? "PUT" : "POST", json: { ...f, end_date: f.end_date || null } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cycles", athleteId] });
      qc.invalidateQueries({ queryKey: ["analysis", athleteId] });
      onDone();
    },
    onError: (e: Error) => setError(e.message),
  });
  return (
    <form onSubmit={(e: FormEvent) => { e.preventDefault(); setError(""); save.mutate(); }} className="grid gap-3 rounded-lg border border-line bg-page/60 p-3 sm:grid-cols-[minmax(0,1fr)_9.5rem_9.5rem]">
      <Field label="Name"><Input required maxLength={100} value={f.label} placeholder="e.g. Track 2027" onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
      <Field label="From"><Input type="date" required value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} /></Field>
      <Field label="To (empty = ongoing)"><Input type="date" value={f.end_date} onChange={(e) => setF({ ...f, end_date: e.target.value })} /></Field>
      <div className="flex flex-wrap items-center gap-2 sm:col-span-3">
        <Button type="submit" disabled={save.isPending}>{initial ? "Save" : "Add"}</Button>
        <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        <ErrorText>{error}</ErrorText>
      </div>
    </form>
  );
}

function SeasonsPanel({ canEdit }: { canEdit: boolean }) {
  const { athleteId } = useScope();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["cycles", athleteId], queryFn: () => api<{ cycles: Cycle[] }>(`/api/athletes/${athleteId}/cycles`) });
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/athletes/${athleteId}/cycles/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["cycles", athleteId] });
      qc.invalidateQueries({ queryKey: ["analysis", athleteId] });
    },
  });
  const cycles = [...(data?.cycles ?? [])].sort((a, b) => b.start_date.localeCompare(a.start_date));
  return (
    <Panel title="Seasons" aside="shaded in the fitness trend, compared below">
      {canEdit && editing === "new" && <div className="mb-3"><CycleForm onDone={() => setEditing(null)} /></div>}
      {cycles.length === 0 ? <p className="text-[13px] text-ink-3">No seasons yet, e.g. "XC 2026" or "Track 2027".</p> : (
        <TableWrap>
          <table className="data">
            <tbody>
              {cycles.map((cy) => editing === cy.id ? (
                <tr key={cy.id}><td colSpan={3}><CycleForm initial={cy} onDone={() => setEditing(null)} /></td></tr>
              ) : (
                <tr key={cy.id}>
                  <td className="font-medium">{cy.label}</td>
                  <td><Muted>{cy.start_date} – {cy.end_date ?? "ongoing"}</Muted></td>
                  <td className="text-right">
                    {canEdit && (
                      <span className="inline-flex gap-3">
                        <button className="text-ink-3 hover:text-ink" aria-label="Edit" onClick={() => setEditing(cy.id)}><Pencil size={14} /></button>
                        <button className="text-ink-3 hover:text-warn" aria-label="Delete" onClick={() => confirm(`Delete "${cy.label}"?`) && remove.mutate(cy.id)}><Trash2 size={14} /></button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
      {canEdit && editing !== "new" && <Button variant="ghost" className="mt-3" onClick={() => setEditing("new")}><Plus size={14} /> Add a season</Button>}
      {canEdit && <p className="mt-2 text-xs text-ink-3">Changing seasons updates the analysis (takes a few minutes).</p>}
    </Panel>
  );
}

/** For athletes without watch data, on the Overview: after three weeks without a measurement, ask how training went
 * (a few taps instead of a form); while an entered break or easy-only stretch is open, ask whether it's still going. */
export function TrainingCheck({ c }: { c: Correction }) {
  const { athleteId, canEdit, managed, name } = useScope();
  const your = managed ? `${name ?? "the athlete"}'s` : "your";
  const { data } = useTraining(athleteId);
  const qc = useQueryClient();
  const [step, setStep] = useState<"ask" | "break" | "easy">("ask");
  const [f, setF] = useState({ from: "", runAgain: "", after: "workouts" as "workouts" | "easy", firstWorkout: "", easySince: "" });
  const [error, setError] = useState("");
  const [, rerender] = useState(0);
  const save = useMutation({
    mutationFn: async (calls: { url: string; method: string; json?: unknown }[]) => {
      for (const call of calls) await api(call.url, { method: call.method, json: call.json });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["training", athleteId] });
      qc.invalidateQueries({ queryKey: ["analysis", athleteId] });
      setStep("ask");
    },
    onError: (e: Error) => setError(e.message),
  });
  if (!canEdit || c.basis === "watch" || !data) return null;
  const today = isoToday();
  const base = `/api/athletes/${athleteId}/phases`;
  const snoozed = (key: string) => (localStorage.getItem(key) ?? "") >= today;
  const snooze = (key: string, days: number) => { localStorage.setItem(key, addDays(today, days)); rerender((n) => n + 1); };
  const card = "rounded-lg border border-line bg-card px-4 py-3 text-[13px]";
  const chip = (on: boolean) => `rounded-md border px-2.5 py-1.5 text-[13px] ${on ? "border-accent bg-active font-medium text-ink" : "border-line text-ink-2 hover:bg-hover"}`;
  const dateInput = (value: string, set: (v: string) => void, opts: { min?: string; required?: boolean } = {}) => (
    <Input type="date" value={value} max={today} min={opts.min} required={opts.required} onChange={(e) => set(e.target.value)} className="w-[10.5rem]" />
  );

  // 1. An entered break or easy-only stretch that is still open: is it still going?
  const open = data.phases.find((p) => p.source === "manual" && p.end_date === null);
  if (open) {
    const key = `lactate.trainingCheck.${open.id}`;
    if (snoozed(key)) return null;
    const isBreak = open.kind === "break";
    const end = (until: string) => {
      const last = addDays(until, -1);
      return last < open.start_date
        ? { url: `${base}/${open.id}`, method: "DELETE" }
        : { url: `${base}/${open.id}`, method: "PUT", json: { kind: open.kind, start_date: open.start_date, end_date: last, note: open.note } };
    };
    const back = f.runAgain || today;
    return (
      <form className={card} onSubmit={(e: FormEvent) => {
        e.preventDefault(); setError("");
        const calls: { url: string; method: string; json?: unknown }[] = [end(back)];
        if (isBreak && f.after === "easy") calls.push({ url: base, method: "POST", json: { kind: "easy", start_date: back, end_date: null, note: "" } });
        save.mutate(calls);
      }}>
        <p className="font-medium">{isBreak ? `Still on ${your} break (since ${day(open.start_date)})?` : `Still only easy running (since ${day(open.start_date)})?`}</p>
        <div className="mt-2 flex flex-wrap items-end gap-x-3 gap-y-2">
          <Button type="button" variant="ghost" onClick={() => snooze(key, 7)}>{isBreak ? "Yes, still off" : "Yes, still easy"}</Button>
          <span className="text-ink-3">or</span>
          <Field label={isBreak ? "Running again since" : "Workouts again since"}>{dateInput(f.runAgain || today, (v) => setF({ ...f, runAgain: v }), { min: open.start_date })}</Field>
          {isBreak && (
            <div className="flex gap-1">
              <button type="button" className={chip(f.after === "workouts")} onClick={() => setF({ ...f, after: "workouts" })}>with workouts</button>
              <button type="button" className={chip(f.after === "easy")} onClick={() => setF({ ...f, after: "easy" })}>only easy so far</button>
            </div>
          )}
          <Button type="submit" disabled={save.isPending}>Save</Button>
        </div>
        <ErrorText>{error}</ErrorText>
      </form>
    );
  }

  // 2. Three weeks or more since the last measurement and nothing entered for that time: ask once.
  const key = `lactate.breakPrompt.${c.last_measurement}`;
  const covered = data.phases.some((p) => p.source === "manual" && (p.end_date ?? today) >= c.last_measurement);
  if (c.days < 21 || covered || localStorage.getItem(key) === "no") return null;
  const asUsual = () => { localStorage.setItem(key, "no"); rerender((n) => n + 1); };

  const submitBreak = () => {
    const calls: { url: string; method: string; json?: unknown }[] = [];
    const running = f.runAgain || null;
    calls.push({ url: base, method: "POST", json: { kind: "break", start_date: f.from, end_date: running ? addDays(running, -1) : null, note: "" } });
    if (running) {
      const first = f.after === "workouts" ? f.firstWorkout || running : null;
      if (first === null) calls.push({ url: base, method: "POST", json: { kind: "easy", start_date: running, end_date: null, note: "" } });
      else if (first > running) calls.push({ url: base, method: "POST", json: { kind: "easy", start_date: running, end_date: addDays(first, -1), note: "" } });
    }
    save.mutate(calls);
  };

  return (
    <div className={card}>
      <p className="font-medium">How was {your} training since {managed ? "the" : "your"} last measurement on {day(c.last_measurement)}?</p>
      <p className="text-xs text-ink-3">A break or weeks without workouts cost fitness the lactate data can't see yet; the planner then suggests slower paces.</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        <button type="button" className={chip(false)} onClick={asUsual}>As usual, with workouts</button>
        <button type="button" className={chip(step === "break")} onClick={() => setStep("break")}>I took a break</button>
        <button type="button" className={chip(step === "easy")} onClick={() => setStep("easy")}>Only easy running</button>
      </div>
      {step === "break" && (
        <form className="mt-3 grid gap-3" onSubmit={(e: FormEvent) => { e.preventDefault(); setError(""); submitBreak(); }}>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="No running from">{dateInput(f.from, (v) => setF({ ...f, from: v }), { min: c.last_measurement, required: true })}</Field>
            <Field label="Running again since (empty = still off)">{dateInput(f.runAgain, (v) => setF({ ...f, runAgain: v }), { min: f.from || c.last_measurement })}</Field>
          </div>
          {f.runAgain && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="grid gap-1">
                <span className="text-xs text-ink-2">Since then</span>
                <div className="flex gap-1">
                  <button type="button" className={chip(f.after === "workouts")} onClick={() => setF({ ...f, after: "workouts" })}>Workouts again</button>
                  <button type="button" className={chip(f.after === "easy")} onClick={() => setF({ ...f, after: "easy" })}>Only easy so far</button>
                </div>
              </div>
              {f.after === "workouts" && (
                <Field label="First workout on">{dateInput(f.firstWorkout || f.runAgain, (v) => setF({ ...f, firstWorkout: v }), { min: f.runAgain })}</Field>
              )}
            </div>
          )}
          <div className="flex items-center gap-2"><Button type="submit" disabled={save.isPending || !f.from}>Save</Button><ErrorText>{error}</ErrorText></div>
        </form>
      )}
      {step === "easy" && (
        <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(e: FormEvent) => {
          e.preventDefault(); setError("");
          save.mutate([{ url: base, method: "POST", json: { kind: "easy", start_date: f.easySince, end_date: null, note: "" } }]);
        }}>
          <Field label="No workouts since">{dateInput(f.easySince, (v) => setF({ ...f, easySince: v }), { min: c.last_measurement, required: true })}</Field>
          <Button type="submit" disabled={save.isPending || !f.easySince}>Save</Button>
          <ErrorText>{error}</ErrorText>
        </form>
      )}
    </div>
  );
}
