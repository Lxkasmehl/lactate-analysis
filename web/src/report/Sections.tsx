import { useCallback } from "react";
import { certainty, mmss, pace, paceAlt, pct, perUnit, sPer, signed, signedP, signedS, unit } from "../format";
import type { SessionSummary, Similar, Summary } from "../types";
import { Explain, Muted, Panel, Pill, Stat, Swatch, TableWrap } from "../components/ui";
import { Plot } from "../components/Plot";
import { chartColors } from "../theme";
import { factorChart, fitnessTrend, heartRateChart, sessionChart } from "./charts";

export const S1 = "var(--series-1)";
export const S2 = "var(--series-2)";
export const targetColor = (t: string) => (t === "2.0" ? S1 : S2);
const r1 = (v: number) => v.toFixed(1);
type C = ReturnType<typeof chartColors>;

/** The four key numbers: pace at 2 and 3 mmol/L now, change over 8 weeks and a year. */
/** `nowS`: estimated s/km lost since the last measurement (break, less training); adds a "now" figure at 2.0. */
export function KeyNumbers({ s, nowS }: { s: Summary; nowS?: { median: number; lo: number; hi: number } }) {
  const st = s.status;
  const ref = st.current["2.0"];
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-5 md:grid-cols-4">
      {Object.entries(st.current).map(([t, v]) => (
        <Stat key={t} swatch={targetColor(t)} label={`Pace at ${t} mmol/L`} value={pace(v.median)}
          sub={<>{paceAlt(v.median)} · 95% {pace(v.lo95)}–{pace(v.hi95)}</>} />
      ))}
      {nowS && ref && (
        <Stat label="Now, est. at 2.0" value={pace(ref.median + nowS.median)}
          sub={<>since the last measurement · 80% {pace(ref.median + nowS.lo)}–{pace(ref.median + nowS.hi)}</>} />
      )}
      {st.comparisons.map((c) => (
        <Stat key={c.label} label={`vs. ${c.label}`}
          value={<span className={c.verdict === "faster" ? "text-good" : c.verdict === "slower" ? "text-warn" : ""}>{signedS(c.median)}</span>}
          sub={certainty(c)} />
      ))}
    </div>
  );
}

export function StandardConditions({ s }: { s: Summary }) {
  return (
    <Explain title="What “standard conditions” means">
      <p>
        As of the week of {s.status.as_of_week}. Negative = faster. The paces are converted to the same standard so weeks can be
        compared: 5-minute reps with 60 s standing rest, about 15 minutes of reps into the session, on the track, 15°C or cooler,
        first session of the day.
      </p>
    </Explain>
  );
}

export function TargetPaces({ s }: { s: Summary }) {
  const heat = s.fitness.factors.find((f) => f.key === "heat")?.median;
  const hr = s.heart_rate;
  return (
    <>
      <TableWrap>
        <table className="data">
          <thead>
            <tr>
              <th>Workout</th>
              <th className="num"><Swatch color={S1} />2.0 mmol/L</th>
              <th className="num"><Swatch color={S2} />3.0 mmol/L</th>
              {hr && <><th className="num">HR @ 2.0</th><th className="num">HR @ 3.0</th></>}
            </tr>
          </thead>
          <tbody>
            {s.fitness.structures.map((st, i) => (
              <tr key={st.label}>
                <td>{st.label}</td>
                {["2.0", "3.0"].map((t) => (
                  <td key={t} className="num"><span className="font-medium">{pace(st.pace[t].median)}</span><br /><Muted>{pace(st.pace[t].lo95)}–{pace(st.pace[t].hi95)}</Muted></td>
                ))}
                {hr && ["2.0", "3.0"].map((t) => {
                  const h = hr.structures[i]?.hr[t];
                  return <td key={t} className="num">{h ? <>{h.median}<br /><Muted>{h.lo95}–{h.hi95}</Muted></> : "–"}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <Explain className="mt-3">
        <p>
          What 2.0 and 3.0 mmol/L currently correspond to for typical rep structures, under otherwise standard conditions (gray:
          95% range). Short reps with short rest can be run noticeably faster at the same lactate.
          {heat != null && ` Add about ${r1(perUnit(heat))} ${sPer()} per °C above 15°C.`}
        </p>
        {hr && <p>Heart rate is the average over a rep as your watch logs it (bpm): in short reps it never reaches its plateau, so it reads lower at the same lactate.</p>}
      </Explain>
    </>
  );
}

export function TrendChart({ s, height = 420 }: { s: Summary; height?: number }) {
  const build = useCallback((c: C) => fitnessTrend(s, c), [s, unit()]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Plot build={build} height={height} label="Pace at 2.0 and 3.0 mmol/L over time, with sessions as dots" />;
}

export function TrendExplain({ s }: { s: Summary }) {
  return (
    <Explain>
      <p>
        The lines show the pace that would produce exactly 2.0 and 3.0 mmol/L under standard conditions, week by week (shaded:
        80% and 95% certainty). Each dot is one session, converted to that same standard: its raw pace and lactate, corrected
        for conditions, then shifted along your own lactate curve to the nearest target.
      </p>
      <p>
        Dots scatter around the line because of day-to-day form (sleep, fatigue, measurement noise), about
        ±{r1(perUnit(s.fitness.day_to_day_form_sd_s_per_km))} {sPer()} for you. The trend is what's left once that noise is averaged out.
      </p>
    </Explain>
  );
}

export function Cycles({ s }: { s: Summary }) {
  if (!s.cycles.length) return <p className="text-sm text-ink-3">No training cycles defined.</p>;
  const ref = s.fitness.reference_lactate.toFixed(1);
  return (
    <>
      <TableWrap>
        <table className="data">
          <thead>
            <tr><th>Cycle</th><th>Dates</th><th className="num">Sessions</th><th className="num">Pace @ {ref}</th><th className="num">95% range</th><th>vs. previous</th></tr>
          </thead>
          <tbody>
            {s.cycles.map((c) => (
              <tr key={c.label + c.start_date}>
                <td className="font-medium">{c.label}</td>
                <td><Muted>{c.start_date} – {c.end_date ?? "ongoing"}</Muted></td>
                <td className="num">{c.n_sessions}</td>
                {c.pace_at_reference ? (
                  <>
                    <td className="num">{pace(c.pace_at_reference.median)}</td>
                    <td className="num"><Muted>{pace(c.pace_at_reference.lo95)}–{pace(c.pace_at_reference.hi95)}</Muted></td>
                    <td>{c.change_vs_previous ? <>{signedS(c.change_vs_previous.median)} <Pill>{certainty(c.change_vs_previous)}</Pill></> : <Muted>–</Muted>}</td>
                  </>
                ) : (
                  <td colSpan={3} className="num"><Muted>no lactate data in this cycle</Muted></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <Explain className="mt-3"><p>Average standardized pace at {ref} mmol/L over each cycle's weeks with data.</p></Explain>
    </>
  );
}

export function Factors({ s }: { s: Summary }) {
  const build = useCallback((c: C) => factorChart(s, c), [s, unit()]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="grid gap-4 xl:grid-cols-[1.15fr_1fr]">
      <Panel title="Pace cost per condition" aside={sPer()} bodyClass="p-2">
        <Plot build={build} height={110 + 38 * s.fitness.factors.length} label="Effect of each condition, literature prior and estimate" />
        <Explain className="px-2 pb-2">
          <p>
            Every condition is expressed as a pace cost: "+5 {sPer()}" means the condition makes a rep feel like running 5 {sPer()} faster.
            Hollow gray markers are what exercise physiology research would expect before seeing your data; blue is the estimate
            after combining that with your data. Where the blue bar is much narrower than the gray one, your data taught the model
            something; where they overlap almost fully, the number is mostly the literature value.
          </p>
        </Explain>
      </Panel>
      <Panel title="Each factor" aside="click for why" bodyClass="p-0">
        <ul className="divide-y divide-[var(--border)]">
          {s.fitness.factors.map((f) => (
            <li key={f.key}>
              <details className="group px-4 py-2">
                <summary className="flex cursor-pointer list-none items-baseline gap-3 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1">
                    <span className="text-[13px] font-medium">{f.label}</span>{" "}
                    <span className="text-xs text-ink-3">{f.unit}</span>
                  </span>
                  <span className="text-[13px] font-semibold tabular-nums">{signedP(f.median)}</span>
                  <span className="w-28 text-right text-xs text-ink-3 tabular-nums">{signedP(f.ci95[0])} to {signedP(f.ci95[1])}</span>
                </summary>
                <div className="mt-1.5 space-y-1 text-[13px] text-ink-2">
                  <p>{f.rationale}</p>
                  <p className="text-xs text-ink-3">{f.n_reps_affected} reps affected · {f.learned_from_data ? "learned from your data" : "mostly the literature value"}</p>
                </div>
              </details>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

export function Shoes({ s }: { s: Summary }) {
  if (!s.fitness.shoes.length) return <p className="text-sm text-ink-3">No shoes logged yet.</p>;
  return (
    <>
      <TableWrap>
        <table className="data">
          <thead>
            <tr><th>Shoe</th><th className="num">Sessions</th><th className="num">Reps</th><th className="num">vs. typical</th><th className="num">95% range</th><th className="num">Most efficient?</th></tr>
          </thead>
          <tbody>
            {s.fitness.shoes.map((sh) => (
              <tr key={sh.shoe}>
                <td className="font-medium">{sh.shoe}</td>
                <td className="num">{sh.n_sessions}</td>
                <td className="num">{sh.n_reps}</td>
                <td className="num">{signedS(sh.median)}</td>
                <td className="num"><Muted>{signedP(sh.ci95[0])} to {signedP(sh.ci95[1])}</Muted></td>
                <td className="num"><Bar value={sh.prob_most_efficient} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <Explain className="mt-3">
        <p>
          Each logged shoe compared with your typical shoe, in {sPer()} at the same lactate (negative = more efficient). Reps
          without a logged shoe count as your typical shoe. Shoes with few reps are pulled toward "typical" until there's enough
          data, which keeps one lucky session from crowning a winner. {s.fitness.n_reps_with_shoe} reps have a shoe logged.
        </p>
      </Explain>
    </>
  );
}

/** A probability as a small bar with the number. */
function Bar({ value }: { value: number }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-[var(--grid)]"><span className="block h-full bg-accent" style={{ width: `${Math.round(value * 100)}%` }} /></span>
      {pct(value)}
    </span>
  );
}

export function Curve({ s }: { s: Summary }) {
  const { curve, within_session: ws, carryover: co } = s.fitness;
  const hp = ws.held_pace;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="Shape of your curve">
        <div className="mb-3 grid grid-cols-2 gap-4">
          <Stat label="Resting baseline" value={<>{curve.baseline_mmol.median}<span className="text-sm font-normal text-ink-3"> mmol/L</span></>} />
          <Stat label="2.0 → 3.0 mmol/L" value={<>{r1(perUnit(curve.s_per_km_2_to_3.median))}<span className="text-sm font-normal text-ink-3"> {sPer()} faster</span></>}
            sub={`95% ${r1(perUnit(curve.s_per_km_2_to_3.lo95))}–${r1(perUnit(curve.s_per_km_2_to_3.hi95))}`} />
        </div>
        <Explain>
          <p>
            The model uses the classic lactate curve: a resting baseline plus a part that rises exponentially with speed. This is
            why a simple lactate ÷ speed ratio misleads: running {unit() === "mi" ? "8 s/mi" : "5 s/km"} slower around 2 mmol/L lowers
            lactate by roughly {Math.round(curve.lactate_drop_5s_slower_pct.median)}% with no change in fitness at all. The
            normalized pace in this app corrects for that.
          </p>
          <p>
            <strong>How sure is this?</strong> Because you steer pace by lactate, each workout type is run at almost the same pace,
            so the data alone can't fully tell "steep curve, short reps much easier" apart from "flat curve, short reps a bit
            easier". The steepness therefore leans on values from the literature.
          </p>
        </Explain>
      </Panel>
      <Panel title="Lactate over a session" aside={`${pct(ws.prob_depends_on_level)} sure it depends on the level`}>
        <TableWrap>
          <table className="data mb-3">
            <thead><tr><th>Running at</th><th className="num">+10 min, same pace</th><th className="num">95% range</th><th className="num">Chance it rises</th></tr></thead>
            <tbody>
              {ws.by_level.map((row) => (
                <tr key={row.lactate}>
                  <td>{r1(row.lactate)} mmol/L</td>
                  <td className="num font-medium">{signed(row.pct_per_10min.median, 0)}%</td>
                  <td className="num"><Muted>{signed(row.pct_per_10min.lo95, 0)} to {signed(row.pct_per_10min.hi95, 0)}%</Muted></td>
                  <td className="num">{pct(row.prob_rises)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
        <Explain>
          <p>
            Lactate does not have to rise over a session at the same pace: below threshold it often peaks after the first reps
            and then holds or falls, closer to threshold it tends to climb, and this differs between athletes. The model therefore
            assumes no direction and learns from your data how it depends on the level a session runs at. The planner uses these
            values for later reps.
          </p>
          {hp.n > 0 && (
            <p>
              In your log, between two measurements of the same session with the pace held (within ±{Math.round(perUnit(hp.tolerance_s_per_km))} {sPer()}),
              lactate went down {hp.down} times, stayed the same {hp.same} times and went up {hp.up} times ({hp.n_whole_segments} of
              these compare all reps between the measurements, the rest only the two measured reps).
            </p>
          )}
        </Explain>
      </Panel>
      <Panel title="The reps before a measurement" className="lg:col-span-2">
        <div className="mb-3 flex flex-wrap gap-x-8 gap-y-3">
          {co.examples.map((ex) => (
            <Stat key={ex.label} label={`after a ${ex.label} rep`} value={`${Math.round(ex.earlier_reps_pct.median)}%`} sub="share of the earlier reps" />
          ))}
          <Stat label="Time constant" value={<>{co.tau_min.median}<span className="text-sm font-normal text-ink-3"> min</span></>}
            sub={`95% ${co.tau_min.lo95}–${co.tau_min.hi95} · ${co.learned_from_data ? "learned from your data" : `mostly prior (${co.prior_tau_min} min)`}`} />
        </div>
        <Explain>
          <p>
            Blood lactate lags behind what the muscles produce by a few minutes, so a reading after a short rep still largely
            reflects the reps before it. The model mixes the measured rep's pace with the average pace of the reps before it.
            With even pacing this changes nothing; it matters when you sped up or slowed down before a measurement.
          </p>
          <p>
            Of {co.n_later_reps} measurements after the first rep, the pace of the earlier reps is known for {co.n_from_sheet}, is
            estimated from the earlier measured reps of the same session for {co.n_from_earlier_tests} and is unknown for {co.n_unknown}.
            {co.n_uneven > 0 && ` ${co.n_uneven} measurements followed reps more than ${Math.round(perUnit(co.uneven_threshold_s))} ${sPer()} apart (fastest vs. slowest earlier rep).`}
          </p>
        </Explain>
      </Panel>
    </div>
  );
}

export function HeartRate({ s }: { s: Summary }) {
  const build = useCallback((c: C) => heartRateChart(s, c), [s, unit()]); // eslint-disable-line react-hooks/exhaustive-deps
  const hr = s.heart_rate;
  if (!hr) return <p className="text-sm text-ink-3">Not enough reps with both heart rate and lactate yet.</p>;
  return (
    <Panel title="Heart rate at 2.0 mmol/L" aside={`${hr.n_reps} reps`} bodyClass="p-2">
      <div className="flex flex-wrap gap-x-8 gap-y-3 px-2 pt-1 pb-2">
        <Stat label="2.0 → 3.0 mmol/L" value={<>+{hr.bpm_2_to_3.median}<span className="text-sm font-normal text-ink-3"> bpm</span></>} sub={`95% ${hr.bpm_2_to_3.lo95}–${hr.bpm_2_to_3.hi95}`} />
        <Stat label="Heat" value={<>+{hr.heat_bpm_per_c}<span className="text-sm font-normal text-ink-3"> bpm/°C</span></>} sub="above 15°C" />
      </div>
      <Plot build={build} height={300} label="Heart rate at 2.0 mmol/L per week" />
      <Explain className="px-2 pb-2">
        <p>
          Average heart rate that goes with 2.0 mmol/L in a 5-minute rep under standard conditions. A falling line at the same
          lactate usually means better fitness or heat acclimatization. Use heart rate as a guide rather than a hard limit.
        </p>
      </Explain>
    </Panel>
  );
}

const SAME_THRESHOLD = 3;

function verdict(m: Similar): { text: string; tone: "good" | "warn" | "" } {
  if (Math.abs(m.normalized_diff) <= SAME_THRESHOLD) return { text: "about the same", tone: "" };
  const better = m.normalized_diff < 0;
  const corrections = Math.abs(m.conditions_correction) + Math.abs(m.curve_correction);
  const sure = corrections <= Math.abs(m.normalized_diff);
  return { text: `${sure ? "clearly" : "probably"} ${better ? "better" : "worse"}`, tone: better ? "good" : "warn" };
}

/** Days between two ISO dates. */
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** Similar earlier sessions, closest in time first, with the session chart against the one picked. */
export function SessionCompare({ s, current, picked, onPick, linkTo }: {
  s: Summary; current: SessionSummary; picked: string | null; onPick: (id: string | null) => void; linkTo: (m: Similar) => string | null;
}) {
  const byId = Object.fromEntries(s.fitness.sessions.map((x) => [x.session_id, x]));
  const matches = [...(s.similar_sessions[current.session_id] ?? [])].sort((a, b) => daysApart(a.date, current.date) - daysApart(b.date, current.date));
  const other = picked ? byId[picked] ?? null : null;
  const build = useCallback((c: C) => sessionChart(current, other, c), [current, other, unit()]); // eslint-disable-line react-hooks/exhaustive-deps
  // "contents": chart and table become cells of the page's grid; the table spans the full width.
  return (
    <div className="contents">
      {current.segments.length > 0 && (
        <Panel title="Pace and lactate over the session" aside={other ? `dashed: ${other.date} ${other.period ?? ""}` : "click a similar session below to overlay it"} bodyClass="p-2">
          <Plot build={build} height={340} label="Pace per segment and lactate per measurement" />
        </Panel>
      )}
      <Panel title="Similar earlier sessions" aside="closest in time first · click a row to overlay it" bodyClass="p-0" className="xl:col-span-2">
        {matches.length === 0 ? <p className="p-4 text-sm text-ink-3">No earlier sessions like this one.</p> : (
          <TableWrap>
            <table className="data">
              <thead>
                <tr><th>Session</th><th className="num">Ran</th><th className="num">Raw Δ</th><th className="num">Conditions</th><th className="num">Curve</th><th className="num">Normalized Δ</th><th>Verdict</th></tr>
              </thead>
              <tbody>
                {matches.map((m) => {
                  const v = verdict(m);
                  const href = linkTo(m);
                  const active = picked === m.session_id;
                  return (
                    <tr key={m.session_id} className={`link ${active ? "bg-active" : ""}`} onClick={() => onPick(active ? null : m.session_id)}>
                      <td className="whitespace-nowrap">
                        {href ? <a href={href} onClick={(e) => e.stopPropagation()} className="font-medium text-accent hover:underline">{m.date}</a> : m.date} <Muted>{m.period ?? ""}</Muted>
                        <br /><Muted>{m.label ?? m.workout_type ?? ""} · {m.surface_group} · {ago(daysApart(m.date, current.date))}</Muted>
                      </td>
                      <td className="num">{pace(m.mean_pace_s_per_km)}<br /><Muted>{m.mean_lactate.toFixed(1)} mmol/L</Muted></td>
                      <td className="num">{signedP(m.raw_pace_diff)}</td>
                      <td className="num"><Muted>{signedP(m.conditions_correction)}</Muted></td>
                      <td className="num"><Muted>{signedP(m.curve_correction)}</Muted></td>
                      <td className="num font-semibold">{signedP(m.normalized_diff)}</td>
                      <td className={v.tone === "good" ? "text-good" : v.tone === "warn" ? "text-warn" : "text-ink-2"}>{v.text}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        )}
        <Explain className="px-4 py-3">
          <p>
            The columns add up: raw pace difference + conditions correction + lactate-curve correction = normalized difference, all in
            {" "}{sPer()}. Negative = this session was better. Click a row to overlay it in the chart.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>about the same</strong>: within ±{SAME_THRESHOLD} s/km{unit() === "mi" ? ` (${r1(perUnit(SAME_THRESHOLD))} s/mi)` : ""} after correction.</li>
            <li><strong>clearly better / worse</strong>: the difference is bigger than all the model's corrections together.</li>
            <li><strong>probably better / worse</strong>: the verdict comes mainly from the corrections; if the curve or a condition effect is a bit off, it could flip.</li>
            <li>Single sessions vary about ±{Math.round(perUnit(s.fitness.day_to_day_form_sd_s_per_km))} {sPer()} from day to day, so one comparison is a hint; a pattern over several sessions is what counts.</li>
          </ul>
        </Explain>
      </Panel>
    </div>
  );
}

function ago(days: number): string {
  if (days < 14) return `${Math.round(days)} days apart`;
  if (days < 70) return `${Math.round(days / 7)} weeks apart`;
  if (days < 700) return `${Math.round(days / 30.4)} months apart`;
  return `${(days / 365).toFixed(1)} years apart`;
}

export function segmentText(g: SessionSummary["segments"][number]) {
  const from = g.from_rep && g.from_rep < g.to_rep ? `${g.from_rep}–` : "";
  return `${from}${g.to_rep}: ${mmss(g.pace ?? g.measured_pace)}${g.pace == null ? "*" : ""} → ${g.lactate.toFixed(1)}`;
}

export function DataQuality({ s }: { s: Summary }) {
  const dq = s.data_quality;
  const d = s.fitness.diagnostics;
  return (
    <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
      <Panel title="Caveats">
        <ul className="max-w-[80ch] list-disc space-y-1.5 pl-5 text-[13px]">
          <li>
            Model fit: {d.n_reps} reps in {d.n_sessions} sessions.{" "}
            {d.converged ? `Sampling converged (R-hat ${d.max_rhat}, no divergences).` : (
              <span className="text-warn">Sampling did not fully converge (R-hat {d.max_rhat}, {d.n_divergences} divergences): treat numbers with caution.</span>
            )}
          </li>
          {dq.outdoor_temperature_missing_sessions.length > 0 && (
            <li className="text-warn">
              No temperature on {dq.outdoor_temperature_missing_sessions.length} outdoor (non-track) session(s):{" "}
              {dq.outdoor_temperature_missing_sessions.join(", ")}. They were filled in with the average of your recorded
              temperatures in the same month; adding the temperature makes them count fully.
            </li>
          )}
          {dq.assumed_indoor_track_sessions.length > 0 && (
            <li>
              Treated as indoor-track sessions because they're on the track with no temperature logged:{" "}
              {dq.assumed_indoor_track_sessions.join(", ")}. If one of them was outside, add its temperature.
            </li>
          )}
          <li>Indoor sessions get no heat or humidity correction; the "Indoors" factor learns the hall climate's net effect instead.</li>
          {dq.max_effort_rows_excluded > 0 && (
            <li>{dq.max_effort_rows_excluded} rep(s) logged as {dq.max_effort_workout_types.join(", ")} were left out: an all-out effort is a different physiological situation from threshold training.</li>
          )}
          <li>Heart rate is not used to normalize lactate: it's a result of intensity, not a condition. It has its own model.</li>
          <li>One shared lactate-curve shape is assumed over the whole period.</li>
          <li>A large treadmill effect can also come from belt-speed calibration: the model absorbs that into the treadmill factor.</li>
        </ul>
      </Panel>
      <Panel title="How complete each field is" bodyClass="p-0">
        <TableWrap>
          <table className="data">
            <thead><tr><th>Field</th><th className="num">Reps with a value</th></tr></thead>
            <tbody>
              {Object.entries(dq.fill_rates).map(([col, rate]) => (
                <tr key={col}><td>{col}</td><td className="num"><Bar value={rate} /></td></tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </Panel>
    </div>
  );
}
