import { useMemo, useState } from "react";
import { kmh, mmss, mph, pace, paceAlt, unit } from "../format";
import { ENVIRONMENTS, outdoorEquivalentIncline, plan, type Environment, type PlanOptions, type PlanRow } from "../planner";
import type { Summary } from "../types";
import { Card, Check, Field, Input, Muted, Note, Select, TableWrap } from "../components/ui";

const num = (v: string) => {
  const n = parseFloat(v.replace(",", "."));
  return Number.isFinite(n) ? n : null;
};

export function PlannerCard({ s }: { s: Summary }) {
  const P = s.fitness.planner;
  const HR = s.heart_rate?.planner ?? null;
  const [form, setForm] = useState({ workout: "3x10min/60s", lactate: "2.0", env: "Track" as Environment, incline: "1",
    temperature: "15", humidity: "", jogRest: false, secondSession: false, shoe: "" });
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const treadmill = form.env === "Treadmill";
  const indoor = treadmill || form.env === "Indoor track";

  const result = useMemo((): { rows: PlanRow[] } | { error: string } => {
    const opts: PlanOptions = {
      workout: form.workout, lactate: num(form.lactate) ?? 2, env: form.env, incline: num(form.incline) ?? 0,
      temperature: num(form.temperature) ?? P.standard.temperature_c, humidity: num(form.humidity),
      jogRest: form.jogRest, secondSession: form.secondSession, shoe: form.shoe,
    };
    if (opts.lactate <= Math.max(...P.baseline) + 0.1 || opts.lactate > 6) return { error: "Pick a target lactate between about 1.2 and 6 mmol/L." };
    try {
      return { rows: plan(P, HR, opts) };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }, [form, P, HR]);

  return (
    <Card className="mb-12">
      <h2 id="planner" className="mb-2 scroll-mt-20 text-xl font-semibold tracking-tight">Plan a workout</h2>
      <Note>
        Describe the session and the target lactate; you get a pace (and treadmill speed) per rep. Later reps follow what
        your own data shows for lactate over a session at the same pace: slower if it tends to climb, the same or faster if
        it tends to hold or fall. Formats: <code>3x10min/60s</code>, <code>5x1000m/60s</code>,{" "}
        <code>4x1600m/60s + 4x400m/30s</code>, <code>2x3km/90s</code>, <code>6x1mi/1min</code>.
      </Note>
      <div className="mb-4 grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-x-4 gap-y-3">
        <Field label="Workout" className="col-span-full">
          <Input value={form.workout} onChange={(e) => set("workout", e.target.value)} autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Target lactate (mmol/L)">
          <Input type="number" step="0.1" min="1.2" max="6" value={form.lactate} onChange={(e) => set("lactate", e.target.value)} />
        </Field>
        <Field label="Where">
          <Select value={form.env} onChange={(e) => set("env", e.target.value as Environment)}>
            {ENVIRONMENTS.map((env) => <option key={env}>{env}</option>)}
          </Select>
        </Field>
        {treadmill && (
          <Field label="Treadmill incline (%)">
            <Input type="number" step="0.5" min="0" max="10" value={form.incline} onChange={(e) => set("incline", e.target.value)} />
          </Field>
        )}
        {!indoor && (
          <>
            <Field label="Temperature (°C)">
              <Input type="number" step="1" value={form.temperature} onChange={(e) => set("temperature", e.target.value)} />
            </Field>
            <Field label="Humidity (%, optional)">
              <Input type="number" step="5" min="0" max="100" placeholder="–" value={form.humidity} onChange={(e) => set("humidity", e.target.value)} />
            </Field>
          </>
        )}
        <Field label="Shoe">
          <Select value={form.shoe} onChange={(e) => set("shoe", e.target.value)}>
            <option value="">Typical shoe</option>
            {P.shoe_names.map((n) => <option key={n}>{n}</option>)}
          </Select>
        </Field>
        <Check label="Jogging rest" checked={form.jogRest} onChange={(e) => set("jogRest", e.target.checked)} />
        <Check label="Second session today" checked={form.secondSession} onChange={(e) => set("secondSession", e.target.checked)} />
      </div>
      {"error" in result ? (
        <p className="text-sm text-warn">{result.error}</p>
      ) : (
        <PlanTable rows={result.rows} treadmill={treadmill} incline={num(form.incline) ?? 0} outdoorIncline={treadmill ? outdoorEquivalentIncline(P) : null} />
      )}
    </Card>
  );
}

function PlanTable({ rows, treadmill, incline, outdoorIncline }: { rows: PlanRow[]; treadmill: boolean; incline: number; outdoorIncline: number | null }) {
  const avg = rows.reduce((a, r) => a + r.pace.med, 0) / rows.length;
  const hrs = rows[0].hr ? rows.map((r) => r.hr!.med) : null;
  const repLabel = (r: PlanRow) =>
    r.rep.timeS != null ? `${mmss(r.rep.timeS)} min` : r.rep.distM! >= 1000 ? `${(r.rep.distM! / 1000).toFixed(2).replace(/\.?0+$/, "")} km` : `${Math.round(r.rep.distM!)} m`;
  const timed = rows[0].rep.timeS != null;
  return (
    <>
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
              <th>#</th><th>Rep / rest</th><th className="num">Pace (80% range)</th><th className="num">{unit() === "km" ? "per mile" : "per km"}</th>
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
                <td className="num">{pace(r.pace.med)}<br /><Muted>{mmss(r.pace.lo)}–{mmss(r.pace.hi)}</Muted></td>
                <td className="num">{paceAlt(r.pace.med)}</td>
                {treadmill && <td className="num">{kmh(r.pace.med)} km/h<br /><Muted>{mph(r.pace.med)} mph</Muted></td>}
                <td className="num">{r.rep.timeS != null ? `${((r.rep.timeS / r.pace.med) * 1000).toFixed(0)} m` : mmss(r.time)}</td>
                {r.hr && <td className="num">{Math.round(r.hr.med)} bpm<br /><Muted>{Math.round(r.hr.lo)}–{Math.round(r.hr.hi)}</Muted></td>}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </>
  );
}

export function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <div className="text-xs text-ink-2">{label}</div>
      <div className="text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="text-xs text-ink-3 tabular-nums">{sub}</div>}
    </div>
  );
}
