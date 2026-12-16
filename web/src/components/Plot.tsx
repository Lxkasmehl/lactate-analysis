import { useContext, useEffect, useRef } from "react";
import type { Config, Data, Layout } from "plotly.js-dist-min";
import { ThemeContext } from "../themeContext";
import { chartColors } from "../theme";

type Colors = ReturnType<typeof chartColors>;
let plotly: Promise<typeof import("plotly.js-dist-min")> | null = null;
const loadPlotly = () => (plotly ??= import("plotly.js-dist-min"));

/** A Plotly chart. `build` gets the current theme colors and returns traces + layout,
 * so charts follow light/dark mode. Plotly loads on first use (it's large). */
export function Plot({ build, label, height }: { build: (c: Colors) => { data: Data[]; layout: Partial<Layout> }; label: string; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const theme = useContext(ThemeContext);
  useEffect(() => {
    let cancelled = false;
    loadPlotly().then((mod) => {
      const Plotly = (mod as unknown as { default?: typeof mod }).default ?? mod;
      if (cancelled || !ref.current) return;
      const c = chartColors();
      const { data, layout } = build(c);
      const axis = { gridcolor: c.grid, linecolor: c.axis, zeroline: false, tickfont: { color: c.ink2 }, title: { font: { color: c.ink2 } } };
      const full: Partial<Layout> = {
        height, paper_bgcolor: c.card, plot_bgcolor: c.card, font: { family: "inherit", color: c.ink, size: 12 },
        hoverlabel: { bgcolor: c.card, bordercolor: c.axis, font: { color: c.ink } },
        legend: { font: { color: c.ink2 } },
        ...layout,
        xaxis: { ...axis, ...layout.xaxis, title: { ...axis.title, ...(layout.xaxis?.title as object) } },
        yaxis: { ...axis, ...layout.yaxis, title: { ...axis.title, ...(layout.yaxis?.title as object) } },
      };
      const config: Partial<Config> = { displayModeBar: false, responsive: true };
      Plotly.react(ref.current, data, full, config);
    });
    return () => { cancelled = true; };
  }, [build, height, theme]);
  return <div ref={ref} role="img" aria-label={label} style={{ minHeight: height }} />;
}
