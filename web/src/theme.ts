import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";
const KEY = "lactate-theme";

export type ThemeChoice = "system" | Theme;

export function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}

// One small store: the saved choice plus the system setting, which is followed live while the choice is "system".
const media = window.matchMedia("(prefers-color-scheme: dark)");
const systemTheme = (): Theme => (media.matches ? "dark" : "light");
const savedChoice = (): ThemeChoice => {
  const saved = localStorage.getItem(KEY);
  return saved === "light" || saved === "dark" ? saved : "system";
};
let choice: ThemeChoice = savedChoice();
const listeners = new Set<() => void>();
const resolved = (): Theme => (choice === "system" ? systemTheme() : choice);
function emit() {
  applyTheme(resolved());
  listeners.forEach((l) => l());
}
media.addEventListener("change", () => choice === "system" && emit());

export function setThemeChoice(c: ThemeChoice) {
  choice = c;
  if (c === "system") localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, c);
  emit();
}

// Before the first paint, so dark mode doesn't flash white.
applyTheme(resolved());

function subscribe(l: () => void) {
  listeners.add(l);
  return () => { listeners.delete(l); };
}

/** The theme in use, and a setter for the quick toggle: picking what the system uses anyway means "follow the system" again. */
export function useTheme(): [Theme, (t: Theme) => void] {
  const theme = useSyncExternalStore(subscribe, resolved);
  return [theme, (t) => setThemeChoice(t === systemTheme() ? "system" : t)];
}

export function useThemeChoice(): [ThemeChoice, (c: ThemeChoice) => void] {
  return [useSyncExternalStore(subscribe, () => choice), setThemeChoice];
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
