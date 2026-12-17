// Training groups for one workout: who can run together at a shared pace and still land near the target lactate.
// Built on the planner's model draws, per athlete. A group runs one pace profile: the average of its members'
// own (even) rep paces, shifted so that the member furthest from the target is as close as possible.
import { quantile } from "./format";
import { lactateAt, planDraws, type PlanDraws, type PlanOptions, type Range } from "./planner";
import type { Planner } from "./types";

export interface GroupInput { id: string; name: string; planner: Planner; /** s/km slower than the trend (break correction), as in the planner. */ offsetS?: number }
export interface MemberResult {
  id: string; name: string;
  /** The athlete's own average pace for the target (s/km). */
  ownPace: number;
  /** Highest lactate over the reps at the group's pace (median and 80% range over the model's uncertainty). */
  peak: Range;
}
export interface Group { members: MemberResult[]; paces: number[]; avgPace: number; worst: number }
export interface GroupResult { groups: Group[]; reps: PlanDraws["reps"]; tolerance: number; target: number }

const MAX_DRAWS = 150;

interface Prepared {
  id: string; name: string; even: number[][]; curve: PlanDraws["curve"]; evenMed: number[]; ownPace: number; reps: PlanDraws["reps"];
}

function prepare(a: GroupInput, opts: PlanOptions): Prepared {
  const d = planDraws(a.planner, null, { ...opts, offsetS: a.offsetS ?? 0 });
  const n = d.curve.length;
  const step = Math.max(1, Math.floor(n / MAX_DRAWS));
  const pick = Array.from({ length: Math.ceil(n / step) }, (_, i) => i * step).filter((i) => i < n);
  const even = d.perRep.map((r) => pick.map((i) => r.pace[i]));
  const evenMed = even.map((p) => quantile(p, 0.5));
  return { id: a.id, name: a.name, even, curve: pick.map((i) => d.curve[i]), evenMed,
    ownPace: evenMed.reduce((x, y) => x + y, 0) / evenMed.length, reps: d.reps };
}

/** Median (and 80% range) of the highest lactate over the reps, for a member running `profile`. */
function peakAt(m: Prepared, profile: number[], target: number): Range {
  const peaks = m.curve.map((c, d) => Math.max(...profile.map((p, j) => lactateAt(c, target, m.even[j][d], p))));
  return { med: quantile(peaks, 0.5), lo: quantile(peaks, 0.1), hi: quantile(peaks, 0.9) };
}

/** Shared pace profile for `members` that keeps the worst deviation from the target smallest. */
export function groupPace(members: Prepared[], target: number): { paces: number[]; worst: number; peaks: Range[] } {
  const nReps = members[0].evenMed.length;
  const shape = Array.from({ length: nReps }, (_, j) => members.reduce((s, m) => s + m.evenMed[j], 0) / members.length);
  const at = (shift: number) => {
    const profile = shape.map((p) => p + shift);
    const peaks = members.map((m) => peakAt(m, profile, target));
    const devs = peaks.map((p) => p.med - target);
    return { profile, peaks, over: Math.max(...devs), under: Math.min(...devs) };
  };
  // Slower (larger shift) lowers everyone's lactate; balance the one furthest above against the one furthest below.
  let lo = -40, hi = 40;
  for (let it = 0; it < 32; it++) {
    const mid = (lo + hi) / 2;
    const r = at(mid);
    if (r.over + r.under > 0) lo = mid; else hi = mid;
  }
  const r = at((lo + hi) / 2);
  return { paces: r.profile, peaks: r.peaks, worst: Math.max(r.over, -r.under) };
}

/**
 * Splits athletes into groups along their own pace. With `groups` unset: the fewest groups in which nobody is
 * further than `tolerance` mmol/L from the target (alone if needed). With `groups` = k: exactly k groups, as even as possible.
 */
export function makeGroups(athletes: GroupInput[], opts: PlanOptions, tolerance: number, groups?: number): GroupResult {
  const prepared = athletes.map((a) => prepare(a, opts)).sort((a, b) => a.ownPace - b.ownPace);
  const n = prepared.length;
  if (n === 0) return { groups: [], reps: [], tolerance, target: opts.lactate };
  const cache = new Map<string, ReturnType<typeof groupPace>>();
  const seg = (i: number, j: number) => {
    const key = `${i}-${j}`;
    if (!cache.has(key)) cache.set(key, groupPace(prepared.slice(i, j + 1), opts.lactate));
    return cache.get(key)!;
  };
  // best[j] = [number of groups, cost] for the first j athletes; split[j] = start of the last group.
  const k = groups ? Math.max(1, Math.min(groups, n)) : null;
  let splits: number[];
  if (k == null) {
    const best: [number, number][] = [[0, 0]];
    const from: number[] = [0];
    for (let j = 1; j <= n; j++) {
      best[j] = [Infinity, Infinity];
      for (let i = 0; i < j; i++) {
        const w = seg(i, j - 1).worst;
        if (w > tolerance && j - 1 > i) continue; // a single athlete is always fine
        const cand: [number, number] = [best[i][0] + 1, best[i][1] + w * w];
        if (cand[0] < best[j][0] || (cand[0] === best[j][0] && cand[1] < best[j][1])) { best[j] = cand; from[j] = i; }
      }
    }
    splits = [];
    for (let j = n; j > 0; j = from[j]) splits.unshift(from[j]);
  } else {
    // Exactly k groups: minimize the worst deviation in any group, then the sum of squares.
    const best: [number, number][][] = Array.from({ length: k + 1 }, () => Array(n + 1).fill([Infinity, Infinity]));
    const from: number[][] = Array.from({ length: k + 1 }, () => Array(n + 1).fill(0));
    best[0][0] = [0, 0];
    for (let g = 1; g <= k; g++) {
      for (let j = g; j <= n; j++) {
        for (let i = g - 1; i < j; i++) {
          if (!Number.isFinite(best[g - 1][i][0])) continue;
          const w = seg(i, j - 1).worst;
          const cand: [number, number] = [Math.max(best[g - 1][i][0], w), best[g - 1][i][1] + w * w];
          const cur = best[g][j];
          if (cand[0] < cur[0] - 1e-9 || (Math.abs(cand[0] - cur[0]) <= 1e-9 && cand[1] < cur[1])) { best[g][j] = cand; from[g][j] = i; }
        }
      }
    }
    splits = [];
    for (let g = k, j = n; g > 0; j = from[g][j], g--) splits.unshift(from[g][j]);
  }
  const bounds = [...splits, n];
  const out: Group[] = [];
  for (let s = 0; s < splits.length; s++) {
    const i = bounds[s], j = bounds[s + 1] - 1;
    const r = seg(i, j);
    out.push({
      paces: r.paces, worst: r.worst, avgPace: r.paces.reduce((a, b) => a + b, 0) / r.paces.length,
      members: prepared.slice(i, j + 1).map((m, x) => ({ id: m.id, name: m.name, ownPace: m.ownPace, peak: r.peaks[x] })),
    });
  }
  return { groups: out, reps: prepared[0].reps, tolerance, target: opts.lactate };
}
