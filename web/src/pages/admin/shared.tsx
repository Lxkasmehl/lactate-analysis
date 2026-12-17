import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../../api";
import { Panel, Skeleton } from "../../components/ui";
import type { chartColors } from "../../theme";

export type Colors = ReturnType<typeof chartColors>;

export const PERIODS = [7, 30, 90, 365] as const;

/** The period (days) from the URL, so a view can be shared or reloaded as it is. */
export function useDays(): [number, (d: number) => void] {
  const [params, setParams] = useSearchParams();
  const days = Number(params.get("days")) || 30;
  return [days, (d) => setParams((p) => { p.set("days", String(d)); return p; }, { replace: true })];
}

export function useAdmin<T>(path: string, days?: number, extra = "") {
  const url = `/api/admin/${path}${days ? `?days=${days}${extra}` : ""}`;
  return useQuery({ queryKey: ["admin", path, days, extra], queryFn: () => api<T>(url), staleTime: 30_000 });
}

/** Panel without the feedback button (the operator doesn't send feedback to himself). */
export function APanel({ title, ...rest }: { title?: string; aside?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return <Panel title={title ? <>{title}</> : undefined} {...rest} />;
}

export const plural = (n: number, word: string, many = `${word}s`) => `${num(n)} ${n === 1 ? word : many}`;
export const num = (n: number | null | undefined) => (n == null ? "–" : n.toLocaleString("en-GB"));
export const pct = (n: number, of: number) => (of ? `${Math.round((100 * n) / of)}%` : "–");

export function ago(iso: string | null | undefined): string {
  if (!iso) return "never";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400 * 1.5) return `${Math.round(s / 3600)} h ago`;
  if (s < 86400 * 60) return `${Math.round(s / 86400)} days ago`;
  return day(iso);
}

export const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "–";
export const dateTime = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "–";

export function duration(seconds: number | null | undefined): string {
  if (seconds == null) return "–";
  if (seconds < 90) return `${Math.round(seconds)} s`;
  if (seconds < 5400) return `${(seconds / 60).toFixed(1)} min`;
  return `${(seconds / 3600).toFixed(1)} h`;
}

/** Change against the previous period of the same length. */
export function Delta({ now, before }: { now: number; before: number }) {
  if (!before && !now) return <span>no change</span>;
  if (!before) return <span>none before</span>;
  // Percentages of tiny numbers say nothing ("+3600%"): give the number instead.
  if (before < 20) return <span>{num(before)} in the period before</span>;
  const change = (now - before) / before;
  const sign = change > 0 ? "+" : change < 0 ? "−" : "±";
  return <span>{sign}{Math.abs(Math.round(change * 100))}% vs previous</span>;
}

/** Ranked list with thin bars: a compact chart for "which X, how many". Value and share as text. */
export function BarList({ items, total, empty = "Nothing yet", limit = 10, onPick }: {
  items: { name: string; count: number; hint?: string }[]; total?: number; empty?: string; limit?: number;
  onPick?: (name: string) => void;
}) {
  if (!items.length) return <div className="py-4 text-center text-[13px] text-ink-3">{empty}</div>;
  const max = Math.max(...items.map((i) => i.count));
  const sum = total ?? items.reduce((a, i) => a + i.count, 0);
  return (
    <ul className="space-y-1.5">
      {items.slice(0, limit).map((i) => (
        <li key={i.name} className={onPick ? "cursor-pointer" : undefined} onClick={onPick ? () => onPick(i.name) : undefined}
          title={`${i.name}: ${num(i.count)} (${pct(i.count, sum)})${i.hint ? ` · ${i.hint}` : ""}`}>
          <div className="mb-0.5 flex items-baseline justify-between gap-3 text-[13px]">
            <span className="truncate">{i.name}</span>
            <span className="shrink-0 tabular-nums text-ink-2">{num(i.count)} <span className="text-ink-3">{pct(i.count, sum)}</span></span>
          </div>
          <div className="h-1.5 rounded-full bg-[var(--grid)]">
            <div className="h-1.5 rounded-full bg-[var(--series-1)]" style={{ width: `${Math.max(2, (100 * i.count) / max)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Tiny trend line for table rows: shape only, the numbers are in the row. */
export function Sparkline({ values, width = 96, height = 22 }: { values: number[]; width?: number; height?: number }) {
  if (values.length < 2) return null;
  const max = Math.max(1, ...values);
  const step = width / (values.length - 1);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(height - 2 - (v / max) * (height - 4)).toFixed(1)}`);
  return (
    <svg width={width} height={height} aria-hidden className="inline-block align-middle">
      <polyline points={pts.join(" ")} fill="none" stroke="var(--series-1)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

/** Small status label with an icon-like dot; status colors only with words. */
export function Badge({ tone, children }: { tone: "good" | "warn" | "muted" | "accent"; children: ReactNode }) {
  const color = { good: "var(--good)", warn: "var(--warn)", muted: "var(--ink-3)", accent: "var(--accent)" }[tone];
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-line px-1.5 text-[11px] text-ink-2">
      <span aria-hidden className="inline-block size-1.5 rounded-full" style={{ background: color }} />{children}
    </span>
  );
}

// ---------- API shapes ----------

export interface SummaryData {
  days: number;
  accounts: { total: number; verified: number; consented: number; new: number; newPrev: number; withSessions: number; coaches: number; coached: number; managed: number; passkeyUsers: number };
  active: { day: number; week: number; month: number };
  traffic: { views: number; viewsPrev: number; visits: number; visitsPrev: number; actions: number; errors: number };
  online: number;
  content: { sessions: number; sessionsNew: number; measurements: number; reps: number; fits: Record<string, number>; feedback: number; feedbackNew: number; linksActive: number; linksPending: number; research: number };
  funnel: { step: string; count: number }[];
  series: { date: string; views: number; visitors: number; users: number; signups: number; sessions: number; actions: number }[];
  growth: { week: string; new: number; total: number }[];
  recent: { id: string; name: string; email: string; created: string; verified: boolean; sessions: number }[];
}

export interface TrafficData {
  days: number;
  daily: { date: string; signedIn: number; signedOut: number; visitors: number }[];
  pages: { name: string; area: string; path: string; views: number; visitors: number; users: number }[];
  visits: { count: number; pagesPerVisit: number; bounce: number };
  entries: Named[]; referrers: Named[]; devices: Named[]; browsers: Named[]; os: Named[]; languages: Named[]; timezones: Named[]; widths: Named[];
  heat: number[][];
  countries: Named[]; cities: Named[]; campaigns: Named[];
}
export interface Named { name: string; count: number }

export interface FeaturesData {
  days: number; weeks: string[];
  features: { name: string; area: string; views: number; users: number; last: string | null; weekly: number[] }[];
  actions: { name: string; route: string; count: number; users: number; coach: number; last: string | null; weekly: number[] }[];
  sessionSources: { name: string; weekly: number[]; total: number }[];
}

export interface UserRow {
  id: string; name: string; email: string; isAdmin: boolean; units: string; created: string; verified: boolean; consent: boolean;
  lastSeen: string | null; sessions: number; measurements: number; lastSession: string | null; sources: Record<string, number>;
  fits: number; fitsFailed: number; lastFit: string | null; passkeys: number; feedback: number; devices: number;
  coaches: number; athletes: number; pendingLinks: number; phases: number; shoes: number; cycles: number; watchDays: number;
  managedAthletes: number; managedBy: string | null; managedById: string | null;
  views30: number; activeDays30: number; logged30: number; analysis30: number; segment: Segment; topFeatures: string[]; place: string | null;
}

export type Segment = "both" | "logs" | "looks" | "coach" | "browse" | "idle" | "managed";
export const SEGMENT_LABELS: Record<Segment, string> = {
  both: "Logs and looks at results", logs: "Logs, rarely looks", looks: "Looks, doesn't log", coach: "Coaching only",
  browse: "Only looked around", idle: "Not active", managed: "Kept by a coach",
};

export interface UserDetailUser { id: string; name: string; email: string; isAdmin: boolean; units: string; created: string; verified: string | null; consent: string | null; lastSeen: string | null; managedBy: string | null; segment: Segment }

export interface UserDetail {
  user: UserDetailUser;
  stats: Pick<UserRow, "sessions" | "measurements" | "lastSession" | "sources" | "fits" | "fitsFailed" | "lastFit" | "passkeys" | "feedback" | "devices" | "coaches" | "athletes" | "managedAthletes" | "pendingLinks" | "phases" | "shoes" | "cycles" | "watchDays">;
  daily: { date: string; views: number; actions: number; analysis: number; logged: number }[];
  features: Named[]; actions: Named[]; places: Named[];
  coachViews: { id: string; name: string; views: number }[];
  sessionMonths: { month: string; count: number }[];
  links: { role: "coach" | "athlete"; id: string; name: string; status: string; since: string | null }[];
  devices: { device: string; browser: string; os: string; signedIn: string; lastSeen: string; expired: boolean }[];
  runs: { status: string; created: string; seconds: number | null; error: string }[];
  feedback: { category: string; message: string; page: string; created: string }[];
  recent: { at: string; kind: string; name: string; scope: string; device: string; place: string }[];
}

export interface NetworkData {
  nodes: { id: string; name: string; email: string; sessions: number; lastSeen: string | null; coach: boolean; managed: boolean; connected: boolean; coachViews30: number }[];
  edges: { coach: string; athlete: string; status: "active" | "pending" | "managed"; since: string | null; views30: number; lastView: string | null }[];
}

export interface SystemData {
  days: number;
  daily: { date: string; done: number; failed: number; reused: number }[];
  durations: { at: string; seconds: number }[];
  fit: { median: number | null; p90: number | null; waitMedian: number | null; count: number };
  queue: { athlete: string; status: string; created: string; started: string | null; heartbeat: string | null }[];
  failures: { athlete: string; at: string; error: string }[];
  tables: Record<string, number>;
  lastFit: string | null; lastHeartbeat: string | null; watchSync: string | null; feedbackUnsent: number; geoDatabase: boolean;
}

export interface EngagementData {
  days: number;
  segments: { key: Segment; label: string; count: number; users: { id: string; name: string }[] }[];
  tools: { names: string[]; bySegment: Record<string, number[]> };
  cohorts: Record<"active" | "logged" | "analyzed", { week: string; size: number; values: number[] }[]>;
  regularity: { weeks: number; count: number }[];
  gaps: Named[]; frequency: Named[]; stickiness: number | null;
  timeToValue: { steps: { key: string; label: string; medianHours: number | null; buckets: Named[] }[]; unconfirmed: number };
  signupSources: Named[];
  form: { opened: number; step2: number; step3: number; saved: number; abandoned: number; abandonedAt: { step: number; count: number }[];
    medianSeconds: number | null; helpers: { watch: number; quick: number; text: number }; devices: Named[]; edits: number };
}

export interface LiveData {
  online: { name: string | null; id: string | null; page: string; device: string; place: string; since: string | null; at: string | null }[];
  stream: { at: string; kind: string; name: string; who: string | null; id: string | null; device: string; place: string }[];
}

export interface ErrorGroup { name: string; count: number; accounts: number; pages: Named[]; browsers: Named[]; last: string | null }
export interface ErrorsData {
  days: number;
  daily: { date: string; browser: number; server: number }[];
  browser: ErrorGroup[]; server: ErrorGroup[];
  requests: { date: string; requests: number; failed: number; avgMs: number | null }[];
  routes: { name: string; label: string; count: number; clientErrors: number; serverErrors: number; avgMs: number; maxMs: number; slow: number }[];
}

export interface GeoData { places: { city: string; country: string; lat: number; lon: number; visits: number; accounts: number }[] }

export function Loading() {
  return (
    <div className="grid gap-3">
      <Skeleton className="h-24" />
      <Skeleton className="h-72" />
    </div>
  );
}
