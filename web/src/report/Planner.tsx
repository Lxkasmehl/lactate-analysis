import { useMemo, useState } from "react";
import { kmh, mmss, mph, pace, paceAlt, perUnit, unit } from "../format";
import { ENVIRONMENTS, outdoorEquivalentIncline, plan, type Environment, type Pacing, type PlanOptions, type PlanRow } from "../planner";
import type { Summary } from "../types";
import { useAnalysis, useScope } from "../data";
import { CORRECTION_MIN_S, CorrectionNote } from "./Training";
import { Check, Explain, Field, Input, Muted, Panel, Select, Stat, TableWrap } from "../components/ui";

const num = (v: string) => {
  const n = parseFloat(v.replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

export function PlannerView({ s }: { s: Summary }) {
  const { athleteId } = useScope();
  const correction = useAnalysis(athleteId).data?.correction ?? null;
  const showCorrection = correction != null && correction.hi_s >= CORRECTION_MIN_S;
  const [applyCorrection, setApplyCorrection] = useState(true);
  // Cautious: the slow end of the range (see Training.tsx).
  const offsetS = showCorrection && applyCorrection ? correction.hi_s : 0;
  const P = s.fitness.planner;
  const HR = s.heart_rate?.planner ?? null;
  const [form, setForm] = useState({ workout: "3x10min/60s", lactate: "2.0", env: "Track" as Environment, incline: "1",
    temperature: "15", humidity: "", jogRest: false, secondSession: false, afternoon: false, shoe: "", pacing: "build" as Pacing });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const treadmill = form.env === "Treadmill";
  const indoor = treadmill || form.env === "Indoor track";

  const result = useMemo((): { rows: PlanRow[] } | { error: string } => {
    const opts: PlanOptions = {
      workout: form.workout, lactate: num(form.lactate) ?? 2, env: form.env, incline: num(form.incline) ?? 0,
      temperature: num(form.temperature) ?? P.standard.temperature_c, humidity: num(form.humidity),
      jogRest: form.jogRest, secondSession: form.secondSession, afternoon: form.afternoon, shoe: form.shoe, pacing: form.pacing, offsetS,
    };
    if (opts.lactate <= Math.max(...P.baseline) + 0.1 || opts.lactate > 6) return { error: "Pick a target lactate between about 1.2 and 6 mmol/L." };
    try {
      return { rows: plan(P, HR, opts) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [form, P, HR, offsetS]);

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[320px_1fr]">
      {showCorrection && <div className="lg:col-span-2"><CorrectionNote c={correction} applied={applyCorrection} onToggle={setApplyCorrection} /></div>}
      <Panel title="Workout" className="lg:sticky lg:top-6">
        <div className="grid grid-cols-2 gap-x-3 gap-y-3">
          <Field label="Workout" className="col-span-2">
            <Input value={form.workout} onChange={(e) => set("workout", e.target.value)} autoComplete="off" spellCheck={false} className="font-mono text-[13px]" />
          </Field>
          <div className="col-span-2 -mt-1 flex flex-wrap gap-1">
            {EXAMPLES.map((w) => (
              <button key={w} type="button" onClick={() => set("workout", w)}
                className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${form.workout === w ? "border-accent text-accent" : "border-line text-ink-3 hover:text-ink"}`}>{w}</button>
            ))}
          </div>
          <Field label="Pacing" className="col-span-2">
            <div className="flex gap-1">
              {([["build", "Build up"], ["even", "Even lactate"]] as const).map(([v, l]) => (
                <button key={v} type="button" onClick={() => set("pacing", v)}
                  className={`flex-1 rounded-md border py-1.5 text-[13px] ${form.pacing === v ? "border-accent bg-active font-medium text-ink" : "border-line text-ink-2 hover:bg-hover"}`}>{l}</button>
              ))}
            </div>
          </Field>
          <Field label="Target lactate (mmol/L)" className="col-span-2">
            <div className="flex gap-1">
              {["1.5", "2.0", "2.5", "3.0"].map((v) => (
                <button key={v} type="button" onClick={() => set("lactate", v)}
                  className={`min-w-10 flex-1 rounded-md border py-1.5 text-[13px] tabular-nums ${form.lactate === v ? "border-accent bg-active font-medium text-ink" : "border-line text-ink-2 hover:bg-hover"}`}>{v}</button>
              ))}
              <Input type="number" step="0.1" min="1.2" max="6" value={form.lactate} onChange={(e) => set("lactate", e.target.value)} className="!w-16 shrink-0" aria-label="Other target lactate" />
            </div>
          </Field>
          <Field label="Where">
            <Select value={form.env} onChange={(e) => set("env", e.target.value as Environment)}>
              {ENVIRONMENTS.map((env) => <option key={env}>{env}</option>)}
            </Select>
          </Field>
          <Field label="Shoe">
            <Select value={form.shoe} onChange={(e) => set("shoe", e.target.value)}>
              <option value="">Typical shoe</option>
              {P.shoe_names.map((n) => <option key={n}>{n}</option>)}
            </Select>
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
                  className={`flex-1 rounded-md border py-1.5 text-[13px] ${(form.afternoon || form.secondSession) === v ? "border-accent bg-active font-medium text-ink" : "border-line text-ink-2 hover:bg-hover"}`}>{l}</button>
              ))}
            </div>
          </Field>
          <Check className="col-span-2 self-start pb-0" label="Second session today (hard session this morning)" checked={form.secondSession}
            onChange={(e) => setForm((f) => ({ ...f, secondSession: e.target.checked, afternoon: e.target.checked || f.afternoon }))} />
        </div>
      </Panel>
      <div className="min-w-0">
        {"error" in result ? (
          <Panel><p className="text-sm text-warn">{result.error}</p></Panel>
        ) : (
          <PlanTable rows={result.rows} treadmill={treadmill} incline={num(form.incline) ?? 0} outdoorIncline={treadmill ? outdoorEquivalentIncline(P) : null} />
        )}
        <Explain className="mt-4" title="How the planner works">
          <p>
            Describe the session and the target lactate; you get a pace (and treadmill speed) per rep. Later reps follow what
            your own data shows for lactate over a session at the same pace: slower if it tends to climb, the same or faster if
            it tends to hold or fall. Formats: <code>3x10min/60s</code>, <code>5x1000m/60s</code>,{" "}
            <code>4x1600m/60s + 4x400m/30s</code>, <code>2x3km/90s</code>, <code>6x1mi/1min</code>.
          </p>
          <p>
            "Build up" starts the first rep at the slow edge of the range (about 90% sure to stay under the target, whatever
            the day's form) and speeds up evenly so the last rep reaches the target. "Even lactate" aims every rep at the target.
            "Lactate" is what the model expects after each rep at that pace.
          </p>
          <p>The ranges are 80% certainty: on a normal day you land inside them; sleep, fatigue and the day's form move you around within them.</p>
        </Explain>
      </div>
    </div>
  );
}

const EXAMPLES = ["3x10min/60s", "5x1000m/60s", "4x1600m/60s + 4x400m/30s", "2x3km/90s"];

function PlanTable({ rows, treadmill, incline, outdoorIncline }: { rows: PlanRow[]; treadmill: boolean; incline: number; outdoorIncline: number | null }) {
  const avg = rows.reduce((a, r) => a + r.planned, 0) / rows.length;
  const hrs = rows[0].hr ? rows.map((r) => r.hr!.med) : null;
  const repLabel = (r: PlanRow) =>
    r.rep.timeS != null ? `${mmss(r.rep.timeS)} min` : r.rep.distM! >= 1000 ? `${(r.rep.distM! / 1000).toFixed(2).replace(/\.?0+$/, "")} km` : `${Math.round(r.rep.distM!)} m`;
  const timed = rows[0].rep.timeS != null;
  return (
    <Panel title="Plan" aside={`${rows.length} reps`}>
      <div className="mb-4 flex flex-wrap gap-x-10 gap-y-3">
        <Stat label="Average target" value={pace(avg)} sub={`${paceAlt(avg)}${treadmill ? ` · ${kmh(avg)} km/h · ${mph(avg)} mph at ${incline}%` : ""}`} />
        {hrs && (
          <Stat label="Heart rate guide" sub="watch average per rep"
            value={`${Math.round(Math.min(...hrs)) === Math.round(Math.max(...hrs)) ? Math.round(hrs[0]) : `${Math.round(Math.min(...hrs))}–${Math.round(Math.max(...hrs))}`} bpm`} />
        )}
        {outdoorIncline != null && <Stat label="Feels like outdoors at" value={`≈ ${outdoorIncline.toFixed(1)}% incline`} sub="by your own treadmill data" />}
      </div>
      <TableWrap>
        <table className="data">
          <thead>
            <tr>
              <th>#</th><th>Rep / rest</th><th className="num">Pace</th><th className="num">Lactate (80%)</th><th className="num">{unit() === "km" ? "per mile" : "per km"}</th>
              {treadmill && <th className="num">Treadmill speed</th>}
              <th className="num">{timed ? "Distance" : "Rep time"}</th>
              {hrs && <th className="num">HR (80% range)</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{repLabel(r)} <Muted>/ {Math.round(r.rep.rest)} s</Muted></td>
                <td className="num"><span className="font-medium">{pace(r.planned)}</span><br /><Muted>target {mmss(perUnit(r.pace.lo))}–{mmss(perUnit(r.pace.hi))}</Muted></td>
                <td className="num">{r.lactate.med.toFixed(1)}<br /><Muted>{r.lactate.lo.toFixed(1)}–{r.lactate.hi.toFixed(1)}</Muted></td>
                <td className="num">{paceAlt(r.planned)}</td>
                {treadmill && <td className="num">{kmh(r.planned)} km/h<br /><Muted>{mph(r.planned)} mph</Muted></td>}
                <td className="num">{r.rep.timeS != null ? `${((r.rep.timeS / r.planned) * 1000).toFixed(0)} m` : mmss(r.time)}</td>
                {r.hr && <td className="num">{Math.round(r.hr.med)} bpm<br /><Muted>{Math.round(r.hr.lo)}–{Math.round(r.hr.hi)}</Muted></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Panel>
  );
}
