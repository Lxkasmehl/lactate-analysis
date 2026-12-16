export const MILE_KM = 1.609344;

export function mmss(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return "?";
  const t = Math.round(seconds);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
}
export const paceKm = (s: number | null | undefined) => `${mmss(s)}/km`;
export const paceMi = (s: number | null | undefined) => (s == null ? "?" : `${mmss(s * MILE_KM)}/mi`);
export const paceBoth = (s: number | null | undefined) => `${paceKm(s)} (${paceMi(s)})`;
export const kmh = (s: number) => (3600 / s).toFixed(1);
export const mph = (s: number) => (3600 / (s * MILE_KM)).toFixed(1);

/** "+1.2", "−0.4", "±0.0" (s/km) */
export function signed(v: number | null | undefined, digits = 1): string {
  if (v == null) return "?";
  if (Math.abs(v) < 0.5 * 10 ** -digits) return `±${(0).toFixed(digits)}`;
  return (v > 0 ? "+" : "−") + Math.abs(v).toFixed(digits);
}
export const signedS = (v: number | null | undefined) => `${signed(v)} s/km`;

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
