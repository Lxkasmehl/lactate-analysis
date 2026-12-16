import { useCallback, useMemo, useState } from "react";
import { certainty, mmss, pace, paceBoth, pct, perUnit, sPer, signed, signedP, signedS, unit } from "../format";
import type { SessionSummary, Similar, Summary } from "../types";
import { Card, Muted, Note, Pill, Section, Select, Swatch, TableWrap } from "../components/ui";
import { Plot } from "../components/Plot";
import { chartColors } from "../theme";
import { factorChart, fitnessTrend, heartRateChart, sessionChart } from "./charts";

const S1 = "var(--series-1)";
const S2 = "var(--series-2)";
const targetSwatch = (t: string) => <Swatch color={t === "2.0" ? S1 : S2} />;
const r1 = (v: number) => v.toFixed(1);

export function Overview({ s }: { s: Summary }) {
  const st = s.status;
  return (
    <Card className="mb-12">
      <div className="mb-4 text-lg font-semibold">{s.headline}</div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(210px,1fr))] gap-4">
        {Object.entries(st.current).map(([t, v]) => (
          <div key={t}>
            <div className="text-xs text-ink-2">{targetSwatch(t)}Pace at {t} mmol/L, standard conditions</div>
            <div className="text-2xl font-semibold tabular-nums">{pace(v.median)}</div>
            <div className="text-xs text-ink-3 tabular-nums">{paceBoth(v.median)} · 95%: {pace(v.lo95)}–{pace(v.hi95)}</div>
          </div>
        ))}
        {st.comparisons.map((c) => (
          <div key={c.label}>
            <div className="text-xs text-ink-2">Change vs. {c.label}</div>
            <div className="text-2xl font-semibold tabular-nums">{signedS(c.median)}</div>
            <div className="text-xs text-ink-3">{certainty(c)}</div>
          </div>
        ))}
      </div>
      <Note className="mt-4 mb-0">
        As of the week of {st.as_of_week}. Negative = faster. "Standard conditions" means: 5-minute reps with 60 s standing
        rest, about 15 minutes of reps into the session, on the track, 15°C or cooler, first session of the day.
      </Note>
    </Card>
  );
}

export function TargetPaces({ s }: { s: Summary }) {
  const heat = s.fitness.factors.find((f) => f.key === "heat")?.median;
  const hr = s.heart_rate;
  return (
    <Section id="targets" title="Target paces for your workouts">
      <Note>
        What 2.0 and 3.0 mmol/L currently correspond to for typical rep structures, under otherwise standard conditions.
        Short reps with short rest can be run noticeably faster at the same lactate.
        {hr && " Heart rate is the average over a rep as your watch logs it: in short reps it never reaches its plateau, so it reads lower at the same lactate."}
        {heat != null && ` Add about ${r1(perUnit(heat))} ${sPer()} per °C above 15°C.`}
      </Note>
      <TableWrap>
        <table className="data">
          <thead>
            <tr>
              <th>Workout</th>
              <th className="num">{targetSwatch("2.0")}Pace @ 2.0</th>
              <th className="num">{targetSwatch("3.0")}Pace @ 3.0</th>
              {hr && <><th className="num">HR @ 2.0</th><th className="num">HR @ 3.0</th></>}
            </tr>
          </thead>
          <tbody>
            {s.fitness.structures.map((st, i) => (
              <tr key={st.label}>
                <td>{st.label}</td>
                {["2.0", "3.0"].map((t) => (
                  <td key={t} className="num">{paceBoth(st.pace[t].median)}<br /><Muted>{pace(st.pace[t].lo95)}–{pace(st.pace[t].hi95)}</Muted></td>
                ))}
                {hr && ["2.0", "3.0"].map((t) => {
                  const h = hr.structures[i]?.hr[t];
                  return <td key={t} className="num">{h ? <>{h.median} bpm<br /><Muted>{h.lo95}–{h.hi95}</Muted></> : "–"}</td>;
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Section>
  );
}

export function Trend({ s }: { s: Summary }) {
  const build = useCallback((c: ReturnType<typeof chartColors>) => fitnessTrend(s, c), [s, unit()]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Section id="trend" title="Is your fitness improving?">
      <Note>
        The lines show the pace that would produce exactly 2.0 and 3.0 mmol/L under standard conditions, week by week
        (shaded: 80% and 95% certainty). Each dot is one session, converted to that same standard: its raw pace and lactate,
        corrected for conditions, then shifted along your own lactate curve to the nearest target. Dots scatter around the
        line because of day-to-day form (sleep, fatigue, measurement noise), about ±{r1(perUnit(s.fitness.day_to_day_form_sd_s_per_km))} {sPer()}{" "}
        for you. The trend is what's left once that noise is averaged out.
      </Note>
      <Card className="p-2"><Plot build={build} height={480} label="Pace at 2.0 and 3.0 mmol/L over time, with sessions as dots" /></Card>
    </Section>
  );
}

export function Cycles({ s }: { s: Summary }) {
  if (!s.cycles.length) return null;
  return (
    <Section id="cycles" title="Training cycles">
      <Note>Average standardized pace at {s.fitness.reference_lactate.toFixed(1)} mmol/L over each cycle's weeks with data.</Note>
      <TableWrap>
        <table className="data">
          <thead>
            <tr><th>Cycle</th><th>Dates</th><th className="num">Sessions</th><th className="num">Pace at {s.fitness.reference_lactate.toFixed(1)} mmol/L</th><th className="num">95% range</th><th>vs. previous cycle</th></tr>
          </thead>
          <tbody>
            {s.cycles.map((c) => (
              <tr key={c.label + c.start_date}>
                <td>{c.label}</td>
                <td><Muted>{c.start_date} – {c.end_date ?? "ongoing"}</Muted></td>
                <td className="num">{c.n_sessions}</td>
                {c.pace_at_reference ? (
                  <>
                    <td className="num">{paceBoth(c.pace_at_reference.median)}</td>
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
    </Section>
  );
}

export function Factors({ s }: { s: Summary }) {
  const build = useCallback((c: ReturnType<typeof chartColors>) => factorChart(s, c), [s, unit()]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Section id="factors" title="What makes a session harder or easier">
      <Note>
        Every condition is expressed as a pace cost: "+5 {sPer()}" means the condition makes a rep feel like running 5 {sPer()}{" "}
        faster. Hollow gray markers are what exercise physiology research would expect before seeing your data; blue is the
        estimate after combining that with your data. Where the blue bar is much narrower than the gray one, your data taught
        the model something; where they overlap almost fully, the number is mostly the literature value.
      </Note>
      <Card className="mb-4 p-2"><Plot build={build} height={110 + 40 * s.fitness.factors.length} label="Effect of each condition, literature prior and estimate" /></Card>
      <TableWrap>
        <table className="data">
          <thead>
            <tr><th>Factor</th><th className="num">Effect</th><th className="num">95% range</th><th className="num">Reps affected</th><th>Source</th><th>Why it matters</th></tr>
          </thead>
          <tbody>
            {s.fitness.factors.map((f) => (
              <tr key={f.key}>
                <td>{f.label}<br /><Muted>{f.unit}</Muted></td>
                <td className="num">{signedS(f.median)}</td>
                <td className="num"><Muted>{signedP(f.ci95[0])} to {signedP(f.ci95[1])}</Muted></td>
                <td className="num">{f.n_reps_affected}</td>
                <td><Pill>{f.learned_from_data ? "learned from your data" : "mostly literature"}</Pill></td>
                <td className="text-ink-3">{f.rationale}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Section>
  );
}

export function Shoes({ s }: { s: Summary }) {
  if (!s.fitness.shoes.length) return null;
  return (
    <Section id="shoes" title="Which shoe is most efficient for you">
      <Note>
        Each logged shoe compared with your typical shoe, in {sPer()} at the same lactate (negative = more efficient). Reps
        without a logged shoe count as your typical shoe. Shoes with few reps are pulled toward "typical" until there's enough
        data, which keeps one lucky session from crowning a winner. {s.fitness.n_reps_with_shoe} reps have a shoe logged.
      </Note>
      <TableWrap>
        <table className="data">
          <thead>
            <tr><th>Shoe</th><th className="num">Sessions</th><th className="num">Reps</th><th className="num">vs. typical shoe</th><th className="num">95% range</th><th className="num">Chance it's your most efficient</th></tr>
          </thead>
          <tbody>
            {s.fitness.shoes.map((sh) => (
              <tr key={sh.shoe}>
                <td>{sh.shoe}</td>
                <td className="num">{sh.n_sessions}</td>
                <td className="num">{sh.n_reps}</td>
                <td className="num">{signedS(sh.median)}</td>
                <td className="num"><Muted>{signedP(sh.ci95[0])} to {signedP(sh.ci95[1])}</Muted></td>
                <td className="num">{pct(sh.prob_most_efficient)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Section>
  );
}

export function Curve({ s }: { s: Summary }) {
  const { curve, within_session: ws, carryover: co } = s.fitness;
  const hp = ws.held_pace;
  return (
    <Section id="curve" title="Your lactate curve">
      <Note>
        The model uses the classic lactate curve: a resting baseline (yours: about {curve.baseline_mmol.median} mmol/L) plus
        a part that rises exponentially with speed. Going from 2.0 to 3.0 mmol/L takes about{" "}
        <strong>{r1(perUnit(curve.s_per_km_2_to_3.median))} {sPer()}</strong> more speed (95%: {r1(perUnit(curve.s_per_km_2_to_3.lo95))}–{r1(perUnit(curve.s_per_km_2_to_3.hi95))}).
        This is why a simple lactate ÷ speed ratio misleads: running {unit() === "mi" ? "8 s/mi" : "5 s/km"} slower around 2 mmol/L lowers lactate by roughly{" "}
        {Math.round(curve.lactate_drop_5s_slower_pct.median)}% with no change in fitness at all. The normalized pace in this app
        corrects for that.
      </Note>
      <Note>
        <strong>Lactate over a session.</strong> Lactate does not have to rise over a session at the same pace: below threshold
        it often peaks after the first reps and then holds or falls, closer to threshold it tends to climb, and this differs
        between athletes. The model therefore assumes no direction and learns from your data how it depends on the level a
        session runs at.
        {hp.n > 0 && ` In your log, between two measurements of the same session with the pace held (within ±${Math.round(perUnit(hp.tolerance_s_per_km))} ${sPer()}), lactate went down ${hp.down} times, stayed the same ${hp.same} times and went up ${hp.up} times (${hp.n_whole_segments} of these compare all reps between the measurements, the rest only the two measured reps).`}
      </Note>
      <TableWrap>
        <table className="data mb-4">
          <thead>
            <tr><th>Session running at</th><th className="num">10 more min of reps, same pace</th><th className="num">95% range</th><th className="num">Probability it rises</th></tr>
          </thead>
          <tbody>
            {ws.by_level.map((row) => (
              <tr key={row.lactate}>
                <td>{r1(row.lactate)} mmol/L</td>
                <td className="num">{signed(row.pct_per_10min.median, 0)}% lactate</td>
                <td className="num"><Muted>{signed(row.pct_per_10min.lo95, 0)} to {signed(row.pct_per_10min.hi95, 0)}%</Muted></td>
                <td className="num">{pct(row.prob_rises)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
      <Note>
        {pct(ws.prob_depends_on_level)} probability that the direction really depends on the level in your data (50% would
        mean no information). Single sessions still vary around these values; the planner uses them for later reps at your
        target lactate.
      </Note>
      <Note>
        <strong>The reps before a measurement.</strong> Blood lactate lags behind what the muscles produce by a few minutes,
        so a reading after a short rep still largely reflects the reps before it. The model mixes the measured rep's pace with
        the average pace of the reps before it; the earlier reps' share is{" "}
        {co.examples.map((ex) => `${Math.round(ex.earlier_reps_pct.median)}% after a ${ex.label} rep`).join(", ")} (time
        constant {co.tau_min.median} min, 95%: {co.tau_min.lo95}–{co.tau_min.hi95};{" "}
        {co.learned_from_data ? "learned from your data" : `still mostly the physiology prior of ${co.prior_tau_min} min`}).
        With even pacing this changes nothing; it matters when you sped up or slowed down before a measurement. Of{" "}
        {co.n_later_reps} measurements after the first rep, the pace of the earlier reps is known for {co.n_from_sheet}, is
        estimated from the earlier measured reps of the same session for {co.n_from_earlier_tests} and is unknown for{" "}
        {co.n_unknown}.
        {co.n_uneven > 0 && ` ${co.n_uneven} measurements followed reps more than ${Math.round(perUnit(co.uneven_threshold_s))} ${sPer()} apart (fastest vs. slowest earlier rep).`}
      </Note>
      <Note>
        <strong>How sure is this?</strong> Because you steer pace by lactate, each workout type is run at almost the same pace,
        so the data alone can't fully tell "steep curve, short reps much easier" apart from "flat curve, short reps a bit
        easier". The steepness therefore leans on values from the literature.
      </Note>
    </Section>
  );
}

export function HeartRate({ s }: { s: Summary }) {
  const build = useCallback((c: ReturnType<typeof chartColors>) => heartRateChart(s, c), [s, unit()]); // eslint-disable-line react-hooks/exhaustive-deps
  const hr = s.heart_rate;
  if (!hr) return null;
  return (
    <Section id="heart-rate" title="Heart rate at 2.0 mmol/L over time">
      <Note>
        Average heart rate that goes with 2.0 mmol/L in a 5-minute rep under standard conditions, from {hr.n_reps} reps with
        both values. A falling line at the same lactate usually means better fitness or heat acclimatization. Going from 2.0
        to 3.0 mmol/L adds about {hr.bpm_2_to_3.median} bpm (95%: {hr.bpm_2_to_3.lo95}–{hr.bpm_2_to_3.hi95}); heat adds about{" "}
        {hr.heat_bpm_per_c} bpm per °C above 15°C. Use heart rate as a guide rather than a hard limit.
      </Note>
      <Card className="p-2"><Plot build={build} height={300} label="Heart rate at 2.0 mmol/L per week" /></Card>
    </Section>
  );
}

const SAME_THRESHOLD = 3;

function verdict(m: Similar): string {
  if (Math.abs(m.normalized_diff) <= SAME_THRESHOLD) return "about the same";
  const dir = m.normalized_diff < 0 ? "better" : "worse";
  const corrections = Math.abs(m.conditions_correction) + Math.abs(m.curve_correction);
  return corrections <= Math.abs(m.normalized_diff) ? `clearly ${dir}` : `probably ${dir}`;
}

export function Compare({ s, initial }: { s: Summary; initial?: string }) {
  const sessions = useMemo(
    () => [...s.fitness.sessions].sort((a, b) => (b.date + (b.period ?? "")).localeCompare(a.date + (a.period ?? ""))),
    [s],
  );
  const byId = useMemo(() => Object.fromEntries(sessions.map((x) => [x.session_id, x])), [sessions]);
  const [picked, setPicked] = useState(initial && byId[initial] ? initial : sessions[0]?.session_id);
  const current = byId[picked];
  const matches = (current && s.similar_sessions[current.session_id]) || [];
  const other = matches[0] ? byId[matches[0].session_id] ?? null : null;
  const build = useCallback((c: ReturnType<typeof chartColors>) => sessionChart(current, other, c), [current, other, unit()]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!current) return null;
  const ref = s.fitness.planner.reference_lactate.toFixed(1);
  const describe = (x: { session_id: string; mean_pace_s_per_km: number; mean_lactate: number }) => {
    const all = byId[x.session_id]?.mean_pace_all_reps;
    return (
      <>
        {pace(x.mean_pace_s_per_km)} at {x.mean_lactate.toFixed(1)} mmol/L
        {all != null && Math.abs(all - x.mean_pace_s_per_km) >= 1 && <><br /><Muted>all reps {pace(all)}</Muted></>}
      </>
    );
  };
  return (
    <Section id="compare" title="Compare with similar sessions">
      <Note>
        Pick a session to see how it went (pace of each segment on top, lactate at each measurement below, the most similar
        earlier session dashed) and the earlier sessions most like it. The columns add up: raw pace difference + conditions
        correction + lactate-curve correction = normalized difference. Negative = the picked session was better.
      </Note>
      <Select aria-label="Session to compare" className="mb-3 max-w-md" value={picked} onChange={(e) => setPicked(e.target.value)}>
        {sessions.map((x) => <option key={x.session_id} value={x.session_id}>{x.date} {x.period ?? ""} · {x.workout_type ?? ""}</option>)}
      </Select>
      {current.segments.length > 0 && <Card className="mb-3 p-2"><Plot build={build} height={360} label="Pace per segment and lactate per measurement" /></Card>}
      <Note>
        This session: <strong>{describe(current)}</strong> · {current.surface_group} · normalized {pace(current.normalized_pace[ref])} @ {ref} mmol/L
      </Note>
      {matches.length === 0 ? (
        <Note>No earlier sessions to compare with.</Note>
      ) : (
        <>
          <TableWrap>
            <table className="data">
              <thead>
                <tr><th>Earlier session</th><th className="num">Ran</th><th className="num">Raw pace Δ</th><th className="num">Conditions Δ</th><th className="num">Lactate-curve Δ</th><th className="num">Normalized Δ</th><th>Verdict</th></tr>
              </thead>
              <tbody>
                {matches.map((m) => (
                  <tr key={m.session_id}>
                    <td>{m.date} {m.period ?? ""}<br /><Muted>{m.workout_type ?? ""} · {m.surface_group}</Muted></td>
                    <td className="num">{describe(m)}</td>
                    <td className="num">{signedP(m.raw_pace_diff)}</td>
                    <td className="num"><Muted>{signedP(m.conditions_correction)}</Muted></td>
                    <td className="num"><Muted>{signedP(m.curve_correction)}</Muted></td>
                    <td className="num"><strong>{signedP(m.normalized_diff)}</strong></td>
                    <td>{verdict(m)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <ul className="mt-3 max-w-[80ch] list-disc pl-5 text-sm text-ink-2">
            <li><strong>about the same</strong>: within ±{SAME_THRESHOLD} s/km{unit() === "mi" ? ` (${r1(perUnit(SAME_THRESHOLD))} s/mi)` : ""} after correction.</li>
            <li><strong>clearly better / worse</strong>: the difference is bigger than all the model's corrections together.</li>
            <li><strong>probably better / worse</strong>: the verdict comes mainly from the corrections; if the curve or a condition effect is a bit off, it could flip.</li>
            <li>Single sessions vary about ±{Math.round(perUnit(s.fitness.day_to_day_form_sd_s_per_km))} {sPer()} from day to day, so one comparison is a hint; a pattern over several sessions is what counts.</li>
          </ul>
        </>
      )}
    </Section>
  );
}

function segmentText(g: SessionSummary["segments"][number]) {
  const from = g.from_rep && g.from_rep < g.to_rep ? `${g.from_rep}–` : "";
  return `${from}${g.to_rep}: ${mmss(g.pace ?? g.measured_pace)}${g.pace == null ? "*" : ""} → ${g.lactate.toFixed(1)}`;
}

export function SessionTable({ s }: { s: Summary }) {
  const sessions = [...s.fitness.sessions].sort((a, b) => (b.date + (b.period ?? "")).localeCompare(a.date + (a.period ?? "")));
  return (
    <Section id="sessions" title="Sessions">
      <Note>
        Most recent first. "Segments" splits the session at each measurement: reps since the previous measurement, their
        average pace and the lactate at the end (* = only the measured rep is known). "Avg pace" is over all reps when every
        segment is known, else over the measured reps. "Normalized" is the session converted to 2.0 mmol/L under standard
        conditions. "Day form" is how far the session sat from your trend that week (positive = a better day than expected).
      </Note>
      <TableWrap>
        <table className="data">
          <thead>
            <tr><th>Date</th><th>Workout</th><th>Segments</th><th className="num">Avg pace</th><th className="num">Avg lactate</th><th className="num">Lactate ÷ speed</th><th className="num">Normalized @ 2.0</th><th className="num">Day form</th></tr>
          </thead>
          <tbody>
            {sessions.map((x) => (
              <tr key={x.session_id}>
                <td className="whitespace-nowrap">{x.date} <Muted>{x.period ?? ""}</Muted></td>
                <td>{x.workout_type ?? "–"}<br /><Muted>{x.surface ?? ""}</Muted></td>
                <td className="tabular-nums">{x.segments.map((g) => <span key={g.to_rep} className="block whitespace-nowrap">{segmentText(g)}</span>)}</td>
                <td className="num">
                  {pace(x.mean_pace_all_reps ?? x.mean_pace_s_per_km)}
                  {x.pacing_change_s != null && Math.abs(x.pacing_change_s) >= 3 && (
                    <><br /><Muted>{x.pacing_change_s < 0 ? "faster" : "slower"} by {Math.round(Math.abs(x.pacing_change_s))} s</Muted></>
                  )}
                </td>
                <td className="num">{x.mean_lactate.toFixed(1)}</td>
                <td className="num"><Muted>{(x.mean_lactate / (1000 / x.mean_pace_s_per_km)).toFixed(2)}</Muted></td>
                <td className="num">{pace(x.normalized_pace["2.0"])}</td>
                <td className="num">{signedS(x.form_s_per_km)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Section>
  );
}

export function DataQuality({ s }: { s: Summary }) {
  const dq = s.data_quality;
  const d = s.fitness.diagnostics;
  return (
    <Section id="quality" title="Data quality and caveats">
      <ul className="mb-4 max-w-[80ch] list-disc space-y-1.5 pl-5 text-sm">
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
      <details>
        <summary className="cursor-pointer text-sm text-ink-2">How complete each field is</summary>
        <TableWrap>
          <table className="data mt-2 max-w-md">
            <thead><tr><th>Field</th><th className="num">% of reps with a value</th></tr></thead>
            <tbody>
              {Object.entries(dq.fill_rates).map(([col, rate]) => (
                <tr key={col}><td>{col}</td><td className="num">{(rate * 100).toFixed(1)}%</td></tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </details>
    </Section>
  );
}
