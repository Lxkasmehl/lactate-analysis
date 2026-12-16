import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../api";
import { paceKm } from "../format";
import type { SessionRecord } from "../sessions";
import { Muted, Note, Pill, Spinner, TableWrap } from "../components/ui";

export function Sessions({ athleteId, canEdit }: { athleteId: string; canEdit: boolean }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["sessions", athleteId],
    queryFn: () => api<{ sessions: SessionRecord[] }>(`/api/athletes/${athleteId}/sessions`),
  });
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Sessions</h1>
        {canEdit && <Link to="/sessions/new" className="rounded-lg bg-accent px-3.5 py-2 text-sm font-medium text-white hover:brightness-110">New session</Link>}
      </div>
      <Note>
        Every session with its reps and lactate values. Saving or deleting one updates the analysis a few minutes later.
        Sessions from the Telegram bot arrive here on their own once you confirm them there.
      </Note>
      {isLoading && <Spinner />}
      {error && <p className="text-warn">{(error as Error).message}</p>}
      {data && (data.sessions.length === 0 ? <Note>No sessions yet.</Note> : (
        <TableWrap>
          <table className="data">
            <thead>
              <tr><th>Date</th><th>Workout</th><th className="num">Reps</th><th>Lactate</th><th className="num">Avg pace (tested reps)</th><th>Source</th></tr>
            </thead>
            <tbody>
              {data.sessions.map((s) => {
                const reps = Object.fromEntries(s.reps.map((r) => [r.number, r]));
                const paces = s.measurements.map((m) => reps[m.after_rep]).filter((r) => r?.distance_m && r?.duration_s)
                  .map((r) => (r.duration_s! / r.distance_m!) * 1000);
                const avg = paces.length ? paces.reduce((a, b) => a + b, 0) / paces.length : null;
                return (
                  <tr key={s.id}>
                    <td className="whitespace-nowrap">
                      {canEdit ? <Link className="text-accent hover:underline" to={`/sessions/${s.id}`}>{s.date}</Link> : s.date} <Muted>{s.period}</Muted>
                    </td>
                    <td>{s.workout_type ?? "–"}<br /><Muted>{s.surface ?? ""}{s.shoe ? ` · ${s.shoe}` : ""}</Muted></td>
                    <td className="num">{s.reps.length}</td>
                    <td className="tabular-nums">{s.measurements.map((m) => `${m.after_rep}: ${m.mmol.toFixed(1)}`).join(" · ")}</td>
                    <td className="num">{avg ? paceKm(avg) : "–"}</td>
                    <td><Pill>{s.source}</Pill></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      ))}
    </>
  );
}
