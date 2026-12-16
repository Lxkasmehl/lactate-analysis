import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api } from "../api";
import { mmss, parseTime } from "../format";
import { emptyForm, emptyRow, formFromRecord, recordFromForm, REST_TYPES, rowsFromWorkout, SURFACES, WORKOUT_TYPES,
  type FormState, type RepRow, type SessionRecord } from "../sessions";
import { Button, Card, ErrorText, Field, Input, Note, Select, Spinner } from "../components/ui";

// Rep rows: a compact 4-column card on phones, one line per rep from "sm" up.
const REP_GRID = "grid grid-cols-4 gap-x-2 gap-y-1 sm:grid-cols-[3rem_6rem_5.5rem_4.5rem_4.5rem_5.5rem_4rem_5rem_1.5rem] sm:gap-x-3";
const CELL = "w-full min-w-0 rounded-md border border-line bg-card px-2 py-1.5 text-sm text-ink tabular-nums outline-none focus:border-accent";

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[0.7rem] text-ink-3 sm:hidden">{label}</span>
      {children}
    </label>
  );
}

export function SessionEdit({ athleteId }: { athleteId: string }) {
  const { id } = useParams();
  const isNew = !id || id === "new";
  const { data, isLoading } = useQuery({
    queryKey: ["session", athleteId, id],
    queryFn: () => api<{ session: SessionRecord }>(`/api/athletes/${athleteId}/sessions/${id}`),
    enabled: !isNew,
  });
  if (!isNew && isLoading) return <Spinner />;
  return <Editor key={id ?? "new"} athleteId={athleteId} id={isNew ? null : id!} initial={isNew ? emptyForm() : formFromRecord(data!.session)} />;
}

function Editor({ athleteId, id, initial }: { athleteId: string; id: string | null; initial: FormState }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [f, setF] = useState<FormState>(initial);
  const [workoutText, setWorkoutText] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const { data: shoes } = useQuery({
    queryKey: ["shoes", athleteId],
    queryFn: () => api<{ shoes: { name: string; retired: boolean }[] }>(`/api/athletes/${athleteId}/shoes`),
  });
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const setRep = (key: number, patch: Partial<RepRow>) => setF((s) => ({ ...s, reps: s.reps.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));
  const restType = f.reps[f.reps.length - 1]?.restType ?? "Stand";

  const done = () => {
    qc.invalidateQueries({ queryKey: ["sessions", athleteId] });
    qc.invalidateQueries({ queryKey: ["analysis", athleteId] });
    navigate("/sessions");
  };
  const save = useMutation({
    mutationFn: (record: SessionRecord) =>
      api(id ? `/api/athletes/${athleteId}/sessions/${id}` : `/api/athletes/${athleteId}/sessions`, { method: id ? "PUT" : "POST", json: record }),
    onSuccess: done,
    onError: (e: Error) => setProblems([e.message]),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/athletes/${athleteId}/sessions/${id}`, { method: "DELETE" }),
    onSuccess: done,
  });

  function fillFromWorkout() {
    try {
      const rows = rowsFromWorkout(workoutText, restType);
      if (f.reps.some((r) => r.time || r.lactate) && !confirm("Replace the reps below?")) return;
      set("reps", rows);
      setProblems([]);
    } catch (e) {
      setProblems([(e as Error).message]);
    }
  }

  function submit() {
    const result = recordFromForm(f);
    if ("problems" in result) setProblems(result.problems);
    else { setProblems([]); save.mutate(result.record); }
  }

  const treadmill = f.surface === "Treadmill";
  return (
    <>
      <h1 className="mb-4 text-2xl font-semibold tracking-tight">{id ? "Edit session" : "New session"}</h1>
      <Card className="mb-6">
        <div className="grid grid-cols-[repeat(auto-fit,minmax(150px,1fr))] gap-x-4 gap-y-3">
          <Field label="Date"><Input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
          <Field label="Time of day">
            <Select value={f.period} onChange={(e) => set("period", e.target.value as "AM" | "PM")}>
              <option value="AM">AM</option><option value="PM">PM</option>
            </Select>
          </Field>
          <Field label="Workout type">
            <Select value={f.workoutType} onChange={(e) => set("workoutType", e.target.value)}>
              <option value="">–</option>
              {WORKOUT_TYPES.map((t) => <option key={t}>{t}</option>)}
            </Select>
          </Field>
          <Field label="Surface">
            <Select value={f.surface} onChange={(e) => set("surface", e.target.value)}>
              {!SURFACES.includes(f.surface) && <option value={f.surface}>{f.surface || "–"}</option>}
              {SURFACES.map((s) => <option key={s}>{s}</option>)}
            </Select>
          </Field>
          {treadmill ? (
            <Field label="Incline (%)"><Input type="number" step="0.5" value={f.incline} onChange={(e) => set("incline", e.target.value)} /></Field>
          ) : (
            <>
              <Field label="Temperature (°C)"><Input type="number" step="1" value={f.temperature} onChange={(e) => set("temperature", e.target.value)} /></Field>
              <Field label="Humidity (%)"><Input type="number" step="1" min="0" max="100" value={f.humidity} onChange={(e) => set("humidity", e.target.value)} /></Field>
            </>
          )}
          <Field label="Shoe">
            <Input list="shoe-list" value={f.shoe} onChange={(e) => set("shoe", e.target.value)} placeholder="model, e.g. Vaporfly 3" />
            <datalist id="shoe-list">{shoes?.shoes.filter((s) => !s.retired).map((s) => <option key={s.name} value={s.name} />)}</datalist>
          </Field>
          <Field label="Strava activity ID (optional)"><Input inputMode="numeric" value={f.strava} onChange={(e) => set("strava", e.target.value.replace(/\D/g, ""))} /></Field>
        </div>
        {f.surface === "Track" && !f.temperature && (
          <p className="mt-2 text-xs text-ink-3">A track session without a temperature counts as an indoor track.</p>
        )}
      </Card>

      <Card className="mb-6">
        <h2 className="mb-1 text-lg font-semibold">Reps</h2>
        <Note>
          Enter every rep you ran, not only the tested ones: the pace of the reps before a measurement matters for the
          lactate. Start from the workout (<code>4x1600m/60s + 4x400m/30s</code>, <code>3x10min/60s</code>) and fill in the
          times, or add reps one by one. Lactate goes on the rep it was measured after.
        </Note>
        <div className="mb-4 flex flex-wrap items-end gap-2">
          <Field label="Workout" className="min-w-60 flex-1">
            <Input value={workoutText} onChange={(e) => setWorkoutText(e.target.value)} placeholder="4x1600m/60s + 4x400m/30s"
              onKeyDown={(e) => e.key === "Enter" && fillFromWorkout()} spellCheck={false} />
          </Field>
          <Button variant="ghost" onClick={fillFromWorkout} disabled={!workoutText.trim()}>Create reps</Button>
        </div>
        {f.reps.length > 0 && (
          <div>
            <div className={`${REP_GRID} hidden border-b border-line pb-1 text-xs font-semibold text-ink-2 sm:grid`}>
              <span>#</span><span>Distance (m)</span><span>Time</span><span className="text-right">Pace</span><span>Rest (s)</span>
              <span>Rest type</span><span>HR</span><span>Lactate</span><span />
            </div>
            {f.reps.map((r) => {
              const t = parseTime(r.time), d = parseFloat(r.distance);
              return (
                <div key={r.key} className={`${REP_GRID} items-center border-b border-line py-2`}>
                  <Cell label="#"><input className={CELL} inputMode="numeric" value={r.number} onChange={(e) => setRep(r.key, { number: e.target.value })} aria-label="Rep number" /></Cell>
                  <Cell label="Distance (m)"><input className={CELL} inputMode="decimal" value={r.distance} onChange={(e) => setRep(r.key, { distance: e.target.value })} aria-label="Distance in meters" /></Cell>
                  <Cell label="Time"><input className={CELL} placeholder="m:ss" value={r.time} onChange={(e) => setRep(r.key, { time: e.target.value })} aria-label="Time" /></Cell>
                  <Cell label="Pace"><span className="block text-right text-sm text-ink-3 tabular-nums">{t && d > 0 ? `${mmss((t / d) * 1000)}/km` : "–"}</span></Cell>
                  <Cell label="Rest (s)"><input className={CELL} inputMode="numeric" value={r.rest} onChange={(e) => setRep(r.key, { rest: e.target.value })} aria-label="Rest in seconds" /></Cell>
                  <Cell label="Rest type">
                    <select className={CELL} value={r.restType} onChange={(e) => setRep(r.key, { restType: e.target.value })} aria-label="Rest type">
                      {REST_TYPES.map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </Cell>
                  <Cell label="HR"><input className={CELL} inputMode="numeric" value={r.hr} onChange={(e) => setRep(r.key, { hr: e.target.value })} aria-label="Average heart rate" /></Cell>
                  <Cell label="Lactate"><input className={CELL} inputMode="decimal" placeholder="mmol/L" value={r.lactate} onChange={(e) => setRep(r.key, { lactate: e.target.value })} aria-label="Lactate" /></Cell>
                  <button className="col-span-4 justify-self-end text-xs text-ink-3 hover:text-warn sm:col-span-1 sm:text-base" aria-label="Remove rep" onClick={() => set("reps", f.reps.filter((x) => x.key !== r.key))}>✕<span className="ml-1 sm:hidden">Remove rep</span></button>
                </div>
              );
            })}
          </div>
        )}
        <Button variant="ghost" className="mt-3" onClick={() => {
          const last = f.reps[f.reps.length - 1];
          set("reps", [...f.reps, { ...emptyRow(f.reps.reduce((m, r) => Math.max(m, parseInt(r.number) || 0), 0) + 1, restType),
            distance: last?.distance ?? "", rest: last?.rest ?? "" }]);
        }}>Add rep</Button>
      </Card>

      <Card className="mb-6">
        <Field label="Notes"><textarea className="min-h-20 w-full rounded-lg border border-line bg-card px-3 py-2 text-[0.95rem] text-ink" value={f.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </Card>

      {problems.length > 0 && <div className="mb-4">{problems.map((p) => <ErrorText key={p}>{p}</ErrorText>)}</div>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={submit} disabled={save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button>
        <Button variant="ghost" onClick={() => navigate("/sessions")}>Cancel</Button>
        <span className="flex-1" />
        {id && <Button variant="danger" onClick={() => confirm("Delete this session?") && remove.mutate()}>Delete session</Button>}
      </div>
    </>
  );
}
