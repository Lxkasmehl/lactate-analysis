import { useEffect, useState } from "react";

export type Theme = "light" | "dark";
const KEY = "lactate-theme";

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

function initial(): Theme {
  const saved = localStorage.getItem(KEY);
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}


// Before the first paint, so dark mode doesn't flash white.
applyTheme(initial());

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => applyTheme(theme), [theme]);
  return [theme, (t) => { localStorage.setItem(KEY, t); setTheme(t); }];
}

/** Current values of the role colors, for Plotly (which can't read CSS variables). */
export function chartColors() {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string) => css.getPropertyValue(name).trim();
  return {
    card: v("--card"), ink: v("--ink"), ink2: v("--ink-2"), grid: v("--grid"), axis: v("--axis"),
    s1: v("--series-1"), s2: v("--series-2"), prior: v("--prior"),
  };
}

export function rgba(hex: string, alpha: number): string {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  return `rgba(${r},${g},${b},${alpha})`;
}
