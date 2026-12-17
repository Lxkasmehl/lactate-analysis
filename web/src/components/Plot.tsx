import { useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Config, Data, Layout } from "plotly.js-dist-min";
import { ThemeContext } from "../themeContext";
import { chartColors } from "../theme";

type Colors = ReturnType<typeof chartColors>;
type PlotlyModule = typeof import("plotly.js-dist-min");
type PlotDiv = HTMLDivElement & { data?: unknown; on?: (event: string, fn: (e: Record<string, unknown>) => void) => void; removeAllListeners?: (event: string) => void };
let plotly: Promise<PlotlyModule> | null = null;
const loadPlotly = () =>
  (plotly ??= import("plotly.js-dist-min").then((mod) => (mod as unknown as { default?: PlotlyModule }).default ?? mod));

/** Touch screens get charts that can't be zoomed: a drag scrolls the page, a tap shows the value.
 * Mice keep drag-to-zoom, with a visible button to undo it. */
const isTouch = () => window.matchMedia("(hover: none) and (pointer: coarse)").matches;

/** A Plotly chart. `build` gets the current theme colors and returns traces + layout,
 * so charts follow light/dark mode. Plotly loads on first use (it's large). */
export function Plot({ build, label, height }: { build: (c: Colors) => { data: Data[]; layout: Partial<Layout> }; label: string; height: number }) {
  const ref = useRef<PlotDiv>(null);
  const theme = useContext(ThemeContext);
  const [zoomed, setZoomed] = useState(false);

  const draw = useCallback(async (fresh: boolean) => {
    const Plotly = await loadPlotly();
    const el = ref.current;
    if (!el) return;
    const touch = isTouch();
    const c = chartColors();
    const { data, layout } = build(c);
    const axis = { gridcolor: c.grid, linecolor: c.grid, zeroline: false, tickfont: { color: c.ink2, size: 11 }, title: { font: { color: c.ink2, size: 11.5 } } };
    const full: Partial<Layout> = {
      height, paper_bgcolor: c.card, plot_bgcolor: c.card, font: { family: '"Inter Variable", -apple-system, sans-serif', color: c.ink, size: 12 },
      hoverlabel: { bgcolor: c.card, bordercolor: c.axis, font: { color: c.ink, size: 12 } },
      legend: { font: { color: c.ink2, size: 11.5 } },
      ...layout,
      xaxis: { ...axis, ...layout.xaxis, title: { ...axis.title, ...(layout.xaxis?.title as object) } },
      yaxis: { ...axis, ...layout.yaxis, title: { ...axis.title, ...(layout.yaxis?.title as object) } },
      dragmode: touch ? false : "zoom",
      // A finger is less precise than a mouse: catch taps a bit further from a point.
      hoverdistance: touch ? 40 : 20,
    };
    if (touch) {
      // Lock every axis (xaxis, yaxis2, ...) so nothing can zoom, not even a double tap.
      const f = full as Record<string, unknown>;
      for (const key of Object.keys(f)) if (/^[xy]axis\d*$/.test(key)) f[key] = { ...(f[key] as object), fixedrange: true };
      // Tapping the legend would hide a series with no obvious way back.
      if (f.legend) f.legend = { ...(f.legend as object), itemclick: false, itemdoubleclick: false };
    }
    const config: Partial<Config> = { displayModeBar: false, responsive: true, doubleClick: touch ? false : "reset+autosize" };
    if (fresh) await Plotly.newPlot(el, data, full, config);
    else await Plotly.react(el, data, full, config);
    setZoomed(false);
    // Any user zoom sets explicit ranges; a reset brings back autorange or the chart's own ranges.
    el.removeAllListeners?.("plotly_relayout");
    el.on?.("plotly_relayout", (e) => {
      const keys = Object.keys(e);
      if (keys.some((k) => /axis\d*\.range\[/.test(k))) setZoomed(true);
      else if (keys.some((k) => /axis\d*\.autorange/.test(k))) setZoomed(false);
    });
  }, [build, height]);

  useEffect(() => { void draw(false); }, [draw, theme]);

  // Follow the container's width (sidebar, grid columns), not only window resizes.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let last = el.clientWidth;
    const ro = new ResizeObserver(() => {
      if (Math.abs(el.clientWidth - last) < 2) return;
      last = el.clientWidth;
      loadPlotly().then((Plotly) => {
        if (el.isConnected && el.data) Plotly.Plots.resize(el);
      });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return (
    <div className="relative w-full min-w-0">
      <div ref={ref} role="img" aria-label={label} className="w-full min-w-0 overflow-hidden" style={{ minHeight: height }} />
      {zoomed && (
        <button type="button" onClick={() => void draw(true)}
          className="absolute right-2 top-2 rounded-md border border-line bg-card px-2.5 py-1 text-xs text-ink-2 shadow-sm hover:text-ink">
          Reset zoom
        </button>
      )}
    </div>
  );
}
