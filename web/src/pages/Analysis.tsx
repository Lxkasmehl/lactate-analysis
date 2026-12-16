import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Analysis as AnalysisData, type Run } from "../api";
import { Button, Card, Note, Spinner } from "../components/ui";
import { PlannerCard } from "../report/Planner";
import { Compare, Curve, Cycles, DataQuality, Factors, HeartRate, Overview, SessionTable, Shoes, TargetPaces, Trend } from "../report/Sections";

const NAV = [
  ["targets", "Targets"], ["planner", "Planner"], ["trend", "Trend"], ["factors", "Factors"], ["curve", "Curve"],
  ["compare", "Compare"], ["sessions", "Sessions"],
] as const;

export function Analysis({ athleteId, canEdit }: { athleteId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const { data, error, isLoading } = useQuery({
    queryKey: ["analysis", athleteId],
    queryFn: () => api<AnalysisData>(`/api/athletes/${athleteId}/analysis`),
    // While a fit is queued or running, look again every 10 s.
    refetchInterval: (q) => (q.state.data?.pending ? 10_000 : false),
  });
  const refresh = useMutation({
    mutationFn: () => api(`/api/athletes/${athleteId}/analysis/refresh`, { method: "POST" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["analysis", athleteId] }),
  });

  if (isLoading) return <p className="text-ink-2"><Spinner /> Loading…</p>;
  if (error) return <p className="text-warn">{(error as Error).message}</p>;
  const s = data!.summary;

  return (
    <>
      <div className="mb-1 flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Lactate fitness</h1>
        <RunStatus pending={data!.pending} failed={data!.failed} />
      </div>
      {s ? (
        <p className="mb-6 text-sm text-ink-3">
          Updated {new Date(data!.run!.finishedAt!).toLocaleString()} · {s.data_summary.n_rows_modeled} of {s.data_summary.n_rows_total} measurements
          modeled · {s.data_summary.n_sessions} sessions · {s.data_summary.date_range[0]} to {s.data_summary.date_range[1]}
        </p>
      ) : null}
      {!s ? (
        <Card className="max-w-2xl">
          <Note className="mb-3">No analysis yet. It appears here a few minutes after the first sessions with lactate values are saved.</Note>
          {canEdit && !data!.pending && <Button variant="ghost" onClick={() => refresh.mutate()}>Run the analysis now</Button>}
        </Card>
      ) : (
        <>
          <nav aria-label="Sections" className="sticky top-14 z-10 -mx-4 mb-6 flex gap-1 overflow-x-auto border-b border-line bg-page/95 px-4 py-2 text-sm backdrop-blur">
            {NAV.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="whitespace-nowrap rounded-md px-2.5 py-1 text-ink-2 hover:bg-[var(--grid)] hover:text-ink">{label}</a>
            ))}
          </nav>
          <Overview s={s} />
          <TargetPaces s={s} />
          <PlannerCard s={s} />
          <Trend s={s} />
          <Cycles s={s} />
          <Factors s={s} />
          <Shoes s={s} />
          <Curve s={s} />
          <HeartRate s={s} />
          <Compare s={s} />
          <SessionTable s={s} />
          <DataQuality s={s} />
        </>
      )}
    </>
  );
}

function RunStatus({ pending, failed }: { pending: Run | null; failed: Run | null }) {
  if (pending) {
    return (
      <span className="flex items-center gap-2 text-sm text-ink-2">
        <Spinner /> {pending.status === "running" ? "Updating the analysis (a few minutes)…" : "Update queued…"}
      </span>
    );
  }
  if (failed) return <span className="text-sm text-warn" title={failed.error ?? ""}>The last update failed: {failed.error}</span>;
  return null;
}
