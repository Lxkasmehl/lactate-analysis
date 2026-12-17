// Chart definitions (Plotly). Pace axes run "faster at the top" with mm:ss ticks.
import type { Data, Layout } from "plotly.js-dist-min";
import { mmss, pace, paceBoth, perUnit, sPer, unit } from "../format";
import { rgba, type chartColors } from "../theme";
import type { SessionSummary, Summary } from "../types";

type C = ReturnType<typeof chartColors>;
export const targetColor = (c: C, target: string) => (target === "2.0" ? c.s1 : c.s2);

function paceAxis(values: number[]): Partial<Layout["yaxis"]> {
  // Round ticks in the display unit, placed on the s/km data.
  const finite = values.filter(Number.isFinite).map(perUnit);
  const lo = 5 * Math.floor(Math.min(...finite) / 5), hi = 5 * Math.ceil(Math.max(...finite) / 5);
  const step = hi - lo > 60 ? 10 : 5;
  const ticks: number[] = [];
  for (let v = lo; v <= hi; v += step) ticks.push(v);
  const back = perUnit(1);
  return { range: [(hi + 1) / back, (lo - 1) / back], tickvals: ticks.map((t) => t / back), ticktext: ticks.map((t) => `${mmss(t)}/${unit()}`) };
}

const nearestTarget = (lactate: number, targets: string[]) =>
  targets.reduce((best, t) => (Math.abs(Math.log(lactate / +t)) < Math.abs(Math.log(lactate / +best)) ? t : best));

export function fitnessTrend(s: Summary, c: C): { data: Data[]; layout: Partial<Layout> } {
  const targets = s.fitness.targets.map((t) => t.toFixed(1));
  const data: Data[] = [];
  const values: number[] = [];
  for (const target of targets) {
    const color = targetColor(c, target);
    const weeks = s.fitness.trend[target];
    const x = weeks.map((w) => w.week_start);
    for (const [lo, hi, alpha] of [["lo95", "hi95", 0.12], ["lo80", "hi80", 0.2]] as const) {
      data.push({ x: [...x, ...[...x].reverse()], y: [...weeks.map((w) => w[hi]), ...weeks.map((w) => w[lo]).reverse()],
        fill: "toself", fillcolor: rgba(color, alpha), line: { width: 0 }, hoverinfo: "skip", showlegend: false,
        legendgroup: target, type: "scatter" });
    }
    values.push(...weeks.flatMap((w) => [w.lo95, w.hi95]));
    data.push({ x, y: weeks.map((w) => w.median), type: "scatter", mode: "lines", line: { color, width: 2 },
      name: `Pace at ${target} mmol/L (trend)`, legendgroup: target,
      customdata: weeks.map((w) => [paceBoth(w.median), pace(w.lo95), pace(w.hi95)]) as unknown as number[],
      hovertemplate: `Week of %{x}<br>%{customdata[0]}<br>95%: %{customdata[1]} – %{customdata[2]}<extra>${target} mmol/L</extra>` });
    const sessions = s.fitness.sessions.filter((x) => nearestTarget(x.mean_lactate, targets) === target);
    values.push(...sessions.map((x) => x.normalized_pace[target]));
    data.push({ x: sessions.map((x) => x.date), y: sessions.map((x) => x.normalized_pace[target]), type: "scatter", mode: "markers",
      name: `Sessions near ${target} mmol/L (normalized)`, legendgroup: target,
      marker: { color, size: 8, line: { color: c.card, width: 2 } },
      customdata: sessions.map((x) => [x.label ?? x.workout_type ?? "", pace(x.mean_pace_s_per_km), x.mean_lactate.toFixed(1),
        paceBoth(x.normalized_pace[target]), perUnit(x.form_s_per_km)]) as unknown as number[],
      hovertemplate: "%{x} – %{customdata[0]}<br>Ran %{customdata[1]} at %{customdata[2]} mmol/L<br>Normalized: %{customdata[3]}" +
        `<br>Day form vs. trend: %{customdata[4]:+.1f} ${sPer()}<extra>${target} mmol/L</extra>` });
  }
  const end = s.data_summary.date_range[1];
  const shapes = s.cycles.map((cy, i) => ({ type: "rect" as const, xref: "x" as const, yref: "paper" as const,
    x0: cy.start_date, x1: cy.end_date ?? end, y0: 0, y1: 1, line: { width: 0 },
    fillcolor: i % 2 === 0 ? rgba(c.prior, 0.12) : "rgba(0,0,0,0)", layer: "below" as const }));
  const annotations = s.cycles.map((cy) => ({ x: cy.start_date, y: 1, xref: "x" as const, yref: "paper" as const,
    text: cy.label, showarrow: false, xanchor: "left" as const, yanchor: "bottom" as const, font: { size: 11, color: c.ink2 } }));
  return { data, layout: { margin: { l: 70, r: 16, t: 28, b: 40 }, hovermode: "closest", shapes, annotations,
    legend: { orientation: "h", y: -0.14 }, yaxis: paceAxis(values) } };
}

export function factorChart(s: Summary, c: C): { data: Data[]; layout: Partial<Layout> } {
  const f = [...s.fitness.factors].reverse();
  const labels = f.map((x) => x.label);
  return {
    data: [
      { x: f.map((x) => perUnit(x.prior_mean)), y: labels, type: "scatter", mode: "markers", name: "Literature prior (before your data)",
        marker: { color: c.card, size: 9, line: { color: c.prior, width: 2 } },
        error_x: { type: "data", array: f.map((x) => perUnit(1.96 * x.prior_sd)), color: c.prior, thickness: 1 },
        hovertemplate: `Prior: %{x:+.1f} ${sPer()}<extra></extra>` },
      { x: f.map((x) => perUnit(x.median)), y: labels, type: "scatter", mode: "markers", name: "Estimate with your data (95%)",
        marker: { color: c.s1, size: 10, line: { color: c.card, width: 2 } },
        error_x: { type: "data", symmetric: false, array: f.map((x) => perUnit(x.ci95[1] - x.median)),
          arrayminus: f.map((x) => perUnit(x.median - x.ci95[0])), color: c.s1, thickness: 2 },
        customdata: f.map((x) => [perUnit(x.ci95[0]), perUnit(x.ci95[1]), x.n_reps_affected, x.unit]) as unknown as number[],
        hovertemplate: `%{x:+.1f} ${sPer()} %{customdata[3]}<br>95%: %{customdata[0]:+.1f} to %{customdata[1]:+.1f}<br>%{customdata[2]} reps affected<extra></extra>` },
    ],
    layout: { margin: { l: 10, r: 16, t: 16, b: 56 }, legend: { orientation: "h", y: 1.02, x: 0, yanchor: "bottom" },
      shapes: [{ type: "line", x0: 0, x1: 0, yref: "paper", y0: 0, y1: 1, line: { color: c.axis, width: 1 } }],
      xaxis: { title: { text: `← makes it easier · pace cost in ${sPer()} · makes it harder →` } },
      yaxis: { automargin: true } },
  };
}

export function heartRateChart(s: Summary, c: C): { data: Data[]; layout: Partial<Layout> } {
  const weeks = s.heart_rate!.trend_at_2;
  const x = weeks.map((w) => w.week_start);
  return {
    data: [
      { x: [...x, ...[...x].reverse()], y: [...weeks.map((w) => w.hi95), ...weeks.map((w) => w.lo95).reverse()], type: "scatter",
        fill: "toself", fillcolor: rgba(c.s1, 0.15), line: { width: 0 }, hoverinfo: "skip", showlegend: false },
      { x, y: weeks.map((w) => w.median), type: "scatter", mode: "lines", line: { color: c.s1, width: 2 }, showlegend: false,
        customdata: weeks.map((w) => [w.lo95, w.hi95]) as unknown as number[],
        hovertemplate: "Week of %{x}<br>%{y:.0f} bpm (95%: %{customdata[0]:.0f}–%{customdata[1]:.0f})<extra></extra>" },
    ],
    layout: { margin: { l: 70, r: 16, t: 16, b: 40 }, yaxis: { title: { text: "bpm at 2.0 mmol/L (5-min reps)" } } },
  };
}

/** One session (and optionally a comparison) as two stacked panels sharing the rep axis:
 * segment pace on top, lactate at each measurement below. */
export function sessionChart(current: SessionSummary, other: SessionSummary | null, c: C): { data: Data[]; layout: Partial<Layout> } {
  const shown = other ? [current, other] : [current];
  const data: Data[] = [];
  shown.forEach((s, i) => {
    const color = i === 0 ? c.s1 : c.prior;
    const dash = i === 0 ? "solid" : "dash";
    const label = `${s.date} ${s.period ?? ""}`.trim();
    const x: (number | null)[] = [], y: (number | null)[] = [], lx: number[] = [], ly: number[] = [], text: string[] = [];
    s.segments.forEach((g) => {
      const segPace = g.pace ?? g.measured_pace;
      const from = g.pace != null && g.from_rep ? g.from_rep : g.to_rep;
      x.push(from - 0.5, g.to_rep + 0.5, null);
      y.push(segPace, segPace, null);
      lx.push(g.to_rep);
      ly.push(g.lactate);
      text.push(`${label}<br>reps ${from}–${g.to_rep}: ${pace(segPace)}${g.pace == null ? " (measured rep only)" : ""}<br>${g.lactate.toFixed(1)} mmol/L`);
    });
    data.push({ x, y, type: "scatter", mode: "lines", line: { color, width: 3, dash }, name: label, legendgroup: label,
      hoverinfo: "skip", xaxis: "x", yaxis: "y" });
    data.push({ x: lx, y: ly, type: "scatter", mode: "markers+lines", line: { color, width: 1, dash: "dot" }, legendgroup: label,
      marker: { color: i === 0 ? color : c.card, size: 9, line: { color, width: 2 } }, showlegend: false, text,
      hovertemplate: "%{text}<extra></extra>", xaxis: "x", yaxis: "y2" });
  });
  const paces = shown.flatMap((s) => s.segments.map((g) => g.pace ?? g.measured_pace));
  const lacMax = Math.max(...shown.flatMap((s) => s.segments.map((g) => g.lactate)));
  const axis = { gridcolor: c.grid, linecolor: c.axis, zeroline: false, tickfont: { color: c.ink2 } };
  return {
    data,
    layout: {
      margin: { l: 70, r: 16, t: 10, b: 40 }, showlegend: shown.length > 1, legend: { orientation: "h", y: -0.18 },
      grid: { rows: 2, columns: 1, pattern: "independent" },
      xaxis: { title: { text: "Rep" }, dtick: 1, anchor: "y2" },
      yaxis: { ...paceAxis(paces), domain: [0.5, 1], title: { text: "Pace" } },
      yaxis2: { ...axis, domain: [0, 0.42], range: [0, Math.max(4, lacMax + 0.5)], title: { text: "mmol/L", font: { color: c.ink2 } } },
    },
  };
}
