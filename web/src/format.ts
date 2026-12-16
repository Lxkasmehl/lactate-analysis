export const MILE_KM = 1.609344;

export function mmss(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "?";
  const t = Math.round(seconds);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
// Display unit, from the signed-in user's preference (km or miles). All data stays in s/km;
// only what is shown is converted. Set once per page render in App.
export type Unit = "km" | "mi";
let UNIT: Unit = "km";
export const setUnit = (u: Unit) => { UNIT = u; };
export const unit = () => UNIT;
const factor = (u: Unit) => (u === "mi" ? MILE_KM : 1);
/** A pace or pace difference in s/km, converted to seconds per display unit. */
export const perUnit = (v: number) => v * factor(UNIT);
/** "s/km" or "s/mi" */
export const sPer = () => `s/${UNIT}`;
const paceIn = (u: Unit, s: number | null | undefined) => (s == null ? "?" : `${mmss(s * factor(u))}/${u}`);
/** Pace in the display unit, "3:20/km" or "5:22/mi". */
export const pace = (s: number | null | undefined) => paceIn(UNIT, s);
/** Pace in the other unit. */
export const paceAlt = (s: number | null | undefined) => paceIn(UNIT === "km" ? "mi" : "km", s);
export const paceBoth = (s: number | null | undefined) => `${pace(s)} (${paceAlt(s)})`;
export const kmh = (s: number) => (3600 / s).toFixed(1);
export const mph = (s: number) => (3600 / (s * MILE_KM)).toFixed(1);

/** "+1.2", "−0.4", "±0.0" (s/km) */
export function signed(v: number | null | undefined, digits = 1): string {
  if (v == null) return "?";
  if (Math.abs(v) < 0.5 * 10 ** -digits) return `±${(0).toFixed(digits)}`;
  return (v > 0 ? "+" : "−") + Math.abs(v).toFixed(digits);
}
/** A pace difference given in s/km, in the display unit without the unit: "+1.6" */
export const signedP = (v: number | null | undefined, digits = 1) => signed(v == null ? v : perUnit(v), digits);
/** Same with the unit: "+1.6 s/mi" */
export const signedS = (v: number | null | undefined) => `${signedP(v)} ${sPer()}`;

export function certainty(c: { verdict: string; prob_faster: number }): string {
  const pct = (p: number) => `${Math.round(p * 100)}%`;
  if (c.verdict === "faster") return `faster, ${pct(c.prob_faster)} sure`;
  if (c.verdict === "slower") return `slower, ${pct(1 - c.prob_faster)} sure`;
  return `no clear change (${pct(c.prob_faster)} chance faster)`;
}

export function quantile(values: number[], q: number): number {
  const a = [...values].sort((x, y) => x - y);
  const pos = (a.length - 1) * q;
  const lo = Math.floor(pos), hi = Math.ceil(pos);
  return a[lo] + (a[hi] - a[lo]) * (pos - lo);
}

export const pct = (p: number) => `${Math.round(p * 100)}%`;

/** "3:27" → 207, "1:02:03" → 3723, "77.5" → 77.5 (seconds); null if unreadable. */
export function parseTime(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (!t) return null;
  const parts = t.split(":");
  if (parts.length > 3 || parts.some((p) => p === "" || isNaN(Number(p)))) return null;
  const v = parts.reduce((acc, p) => acc * 60 + Number(p), 0);
  return v > 0 ? v : null;
}

/** 207 → "3:27", 77.5 → "1:17.5" */
export function formatTime(seconds: number | null | undefined): string {
  if (seconds == null) return "";
  const whole = Math.floor(seconds);
  const frac = Math.round((seconds - whole) * 10);
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  const ss = String(s).padStart(2, "0") + (frac ? `.${frac}` : "");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}
