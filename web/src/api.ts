import type { Summary } from "./types";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const res = await fetch(path, {
    credentials: "same-origin",
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...rest.headers },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  if (!res.ok) {
    let message = res.statusText;
    try {
      const body = await res.json();
      if (typeof body.detail === "string") message = body.detail;
      else if (Array.isArray(body.detail)) message = body.detail.map((d: { msg: string }) => d.msg.replace(/^Value error, /, "")).join("; ");
    } catch {
      /* not JSON */
    }
    throw new ApiError(res.status, message);
  }
  return res.json() as Promise<T>;
}

export interface User { id: string; email: string; displayName: string; units: "km" | "mi"; healthDataConsent: boolean; isAdmin: boolean }
export interface Athlete { id: string; displayName: string; self: boolean; /** A profile this coach keeps (athlete without an account). */ managed?: boolean }
export interface Run {
  id: string; status: string; createdAt: string; startedAt: string | null; finishedAt: string | null; error: string | null;
  /** Only on a queued or running fit: expected duration, and how long the fits before it take. */
  eta?: { expectedSeconds: number; waitSeconds: number; ahead: number };
}
export interface PhaseRef { kind: "break" | "easy"; start_date: string; end_date: string | null; source: string; note: string }
/** Fitness lost around a break, at the reference lactate (s/km, positive = slower). `since`: the last measurement
 * before the break (or the last one); `days`: since the last measurement. */
export interface Correction {
  since: string; last_measurement: string; until: string; days: number; basis: "watch" | "phases";
  median_s: number; lo_s: number; hi_s: number; reference_pace_s: number; daily_s: number[]; phases: PhaseRef[];
}
export interface Analysis { summary: Summary | null; run: Run | null; pending: Run | null; failed: Run | null; correction?: Correction | null }
export interface Passkey { id: string; name: string; created: string; lastUsed: string | null }
