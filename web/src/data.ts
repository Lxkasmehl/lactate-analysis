import { useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { api, type Analysis } from "./api";
import type { SessionRecord } from "./sessions";
import type { SessionSummary } from "./types";

/** Whose data the pages show: the user's own (base "") or a coached athlete's (base "/athletes/<id>", read only). */
export interface AthleteScope { athleteId: string; base: string; canEdit: boolean; name: string | null; /** Coach enters this athlete's data. */ managed?: boolean }
export const ScopeContext = createContext<AthleteScope>({ athleteId: "", base: "", canEdit: false, name: null });
export const useScope = () => useContext(ScopeContext);

export function useAnalysis(athleteId: string) {
  return useQuery({
    queryKey: ["analysis", athleteId],
    queryFn: () => api<Analysis>(`/api/athletes/${athleteId}/analysis`),
    // While a fit is queued or running, look again every 10 s.
    refetchInterval: (q) => (q.state.data?.pending ? 10_000 : false),
  });
}

export function useSessions(athleteId: string) {
  return useQuery({
    queryKey: ["sessions", athleteId],
    queryFn: () => api<{ sessions: SessionRecord[] }>(`/api/athletes/${athleteId}/sessions`),
  });
}

/** The analysis names a session "YYYYMMDD_AM"; the database has one session per date and AM/PM. */
export const analysisId = (s: { date: string; period: string | null }) => `${s.date.replaceAll("-", "")}_${s.period ?? ""}`;

export function analysisById(sessions: SessionSummary[] | undefined) {
  return Object.fromEntries((sessions ?? []).map((x) => [x.session_id, x]));
}

/** Average pace of the reps that got a lactate value (s/km), or null. */
export function testedPace(s: SessionRecord): number | null {
  const reps = Object.fromEntries(s.reps.map((r) => [r.number, r]));
  const paces = s.measurements.map((m) => reps[m.after_rep]).filter((r) => r?.distance_m && r?.duration_s)
    .map((r) => (r.duration_s! / r.distance_m!) * 1000);
  return paces.length ? paces.reduce((a, b) => a + b, 0) / paces.length : null;
}

export const byDateDesc = <T extends { date: string; period: string | null }>(a: T, b: T) =>
  (b.date + (b.period ?? "")).localeCompare(a.date + (a.period ?? ""));
