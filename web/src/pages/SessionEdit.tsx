import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check as CheckIcon, Plus, Trash2, Watch, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useFormTracking } from "../track";
import { api } from "../api";
import { useScope, useSessions } from "../data";
import { formatTime, mmss, pace, parseTime, perUnit, unit } from "../format";
import { applyQuick, emptyForm, emptyRow, formFromRecord, quickMainLabel, quickText, recordFromForm, REST_TYPES, rowsFromWorkout,
  loggedEarlier, SURFACES, type FormState, type QuickKind, type RepRow, type SessionRecord } from "../sessions";
import { Button, Check, ErrorText, Field, Input, PageHeader, Panel, Skeleton } from "../components/ui";
import { StravaNotice } from "../components/StravaNotice";

interface WatchResult {
  date: string | null; period: "AM" | "PM" | null; outdoor: boolean;
  weather: { temperature_c: number; humidity_pct: number } | null;
  laps: { lap: number; distance_m: number; duration_s: number; heart_rate: number | null }[];
  match: null | { ok: false; reason: string } | { ok: true; ambiguous: boolean;
    reps: { number: number; lap: number; distance_m: number | null; duration_s: number; rest_s: number | null; heart_rate: number | null }[] };
}

const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(" ");

// Rep rows: a compact 4-column card on phones, one line per rep from "sm" up.
const REP_GRID = "grid grid-cols-4 gap-x-2 gap-y-1 sm:grid-cols-[2.5rem_5.5rem_5rem_4.5rem_4.5rem_5.5rem_4rem_5rem_1.5rem] sm:gap-x-2.5";
const CELL = "w-full min-w-0 rounded-md border border-line bg-card px-2 py-1.5 text-[13px] text-ink tabular-nums outline-none focus:border-accent focus:ring-2 focus:ring-[var(--active)]";
const EXAMPLES = ["4x1600m/60s + 4x400m/30s", "5x1000m/60s", "3x10min/60s", "2x3km/90s", "6x1mi/1min"];
const STEPS = ["When & where", "Workout", "Times & lactate"] as const;

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-0.5">
      <span className="text-[0.7rem] text-ink-3 sm:hidden">{label}</span>
      {children}
    </label>
  );
}

export function SessionEdit({ isNew = false }: { isNew?: boolean }) {
  // Under /athletes/:id/… the route's own :id is the athlete's, so a new session must not read it.
  const params = useParams();
  const id = isNew ? undefined : params.id;
  const { athleteId } = useScope();
  const { data, isLoading } = useQuery({
    queryKey: ["session", athleteId, id],
    queryFn: () => api<{ session: SessionRecord }>(`/api/athletes/${athleteId}/sessions/${id}`),
    enabled: !!id,
  });
  if (id && isLoading) return <Skeleton className="h-96" />;
  if (id && !data) return <p className="text-sm text-warn">This session couldn't be loaded.</p>;
  return <Editor key={id ?? "new"} id={id ?? null} initial={id ? formFromRecord(data!.session) : emptyForm()} />;
}

/** Small choice buttons: one value of a short list. */
function Chips<T extends string>({ options, value, onChange, label }: { options: readonly T[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => (
        <button key={o} type="button" role="radio" aria-checked={value === o} onClick={() => onChange(o)}
          className={cx("rounded-md border px-2.5 py-1 text-[13px] transition", value === o ? "border-accent bg-active font-medium text-ink" : "border-line text-ink-2 hover:bg-hover")}>
          {o}
        </button>
      ))}
    </div>
  );
}

function Editor({ id, initial }: { id: string | null; initial: FormState }) {
  const { athleteId, base } = useScope();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [f, setF] = useState<FormState>(initial);
  // Editing an existing session starts where the numbers are.
  const [step, setStep] = useState(id ? 2 : 0);
  const [workoutText, setWorkoutText] = useState("");
  const [problems, setProblems] = useState<string[]>([]);
  const [watchFile, setWatchFile] = useState<{ data: ArrayBuffer; name: string } | null>(null);
  const [watchSummary, setWatchSummary] = useState("");
  const [watchNote, setWatchNote] = useState("");
  const [watchBusy, setWatchBusy] = useState(false);
  // Phones: the quick lines are enough most of the time, so the long list of rep cards starts folded.
  const [showReps, setShowReps] = useState(!!id);
  const tracking = useFormTracking(!id, step);
  const { data: shoes } = useQuery({
    queryKey: ["shoes", athleteId],
    queryFn: () => api<{ shoes: { name: string; retired: boolean }[] }>(`/api/athletes/${athleteId}/shoes`),
  });
  const set = <K extends keyof FormState>(k: K, v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const setRep = (key: number, patch: Partial<RepRow>) => setF((s) => ({ ...s, reps: s.reps.map((r) => (r.key === key ? { ...r, ...patch } : r)) }));
  const restType = f.reps[f.reps.length - 1]?.restType ?? "Stand";
  // A second session that day: from the logged sessions unless the athlete says otherwise.
  const { data: logged } = useSessions(athleteId);
  const autoEarlier = loggedEarlier(logged?.sessions, f.date, f.period, id);
  const earlier = f.earlier ?? autoEarlier;

  const done = (savedId?: string) => {
    qc.invalidateQueries({ queryKey: ["sessions", athleteId] });
    qc.invalidateQueries({ queryKey: ["analysis", athleteId] });
    qc.invalidateQueries({ queryKey: ["session", athleteId] });
    navigate(`${base}${savedId ? `/sessions/${savedId}` : "/sessions"}`);
  };
  const save = useMutation({
    mutationFn: (record: SessionRecord) =>
      api<{ session: SessionRecord }>(id ? `/api/athletes/${athleteId}/sessions/${id}` : `/api/athletes/${athleteId}/sessions`, { method: id ? "PUT" : "POST", json: record }),
    onSuccess: (r) => {
      tracking.saved();
      done(r.session?.id ?? id ?? undefined);
    },
    onError: (e: Error) => setProblems([e.message]),
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/athletes/${athleteId}/sessions/${id}`, { method: "DELETE" }),
    onSuccess: () => {
      // Drop it from the cached list at once, so the list doesn't show it until the refetch lands.
      qc.setQueryData<{ sessions: SessionRecord[] }>(["sessions", athleteId], (old) => old && { sessions: old.sessions.filter((x) => x.id !== id) });
      done();
    },
  });

  /** Reps from the workout text; with a watch file, times, rests and heart rate come from its laps. */
  async function fillFromWorkout(text = workoutText) {
    tracking.mark("text");
    try {
      let rows = rowsFromWorkout(text, restType);
      if (watchFile) {
        const r = await readWatch(watchFile.data, text);
        if (r.match?.ok) {
          rows = r.match.reps.map((x) => ({ ...emptyRow(x.number, restType), distance: x.distance_m != null ? String(x.distance_m) : "",
            time: formatTime(x.duration_s), rest: x.rest_s != null ? String(x.rest_s) : "", hr: x.heart_rate != null ? String(x.heart_rate) : "" }));
          setWatchNote(`Times and heart rate from laps ${r.match.reps.map((x) => x.lap).join(", ")} of ${r.laps.length}.` +
            (r.match.ambiguous ? " Another set of laps fits almost as well: check the times." : ""));
        } else if (r.match) {
          setWatchNote(`${r.match.reason} Laps in the file: ${r.laps.map((l) => `${l.lap}) ${l.distance_m} m ${formatTime(l.duration_s)}`).join(", ")}. Reps were created from the text; enter the times by hand.`);
        }
      }
      if (f.reps.some((r) => r.time || r.lactate) && !confirm("Replace the reps you entered?")) return false;
      // Lactate values already typed stay on their rep
      const kept = Object.fromEntries(f.reps.filter((r) => r.lactate).map((r) => [r.number, r.lactate]));
      set("reps", rows.map((r) => ({ ...r, lactate: kept[r.number] ?? "" })));
      setProblems([]);
      return true;
    } catch (e) {
      setProblems([(e as Error).message]);
      return false;
    }
  }

  async function readWatch(data: ArrayBuffer, workout?: string) {
    const q = workout?.trim() ? `?workout=${encodeURIComponent(workout.trim())}` : "";
    return api<WatchResult>(`/api/athletes/${athleteId}/watch-file${q}`, { method: "POST", body: data, headers: { "Content-Type": "application/octet-stream" } });
  }

  async function onWatchFile(file: File | undefined) {
    if (!file) return;
    tracking.mark("watch");
    setWatchBusy(true);
    setWatchNote("");
    try {
      const data = await file.arrayBuffer();
      const r = await readWatch(data);
      setWatchFile({ data, name: file.name });
      const notes = [`${r.laps.length} laps`];
      const patch: Partial<FormState> = {};
      if (!id && r.date && r.period) { patch.date = r.date; patch.period = r.period; notes.push(`${r.date} ${r.period}`); }
      const indoor = ["Treadmill", "Indoor Track"].includes(f.surface);
      if (r.weather && !indoor && !f.temperature) {
        patch.temperature = String(Math.round(r.weather.temperature_c));
        patch.humidity = String(Math.round(r.weather.humidity_pct));
        notes.push(`${patch.temperature}°C, ${patch.humidity}% humidity (Open-Meteo)`);
      }
      setF((s) => ({ ...s, ...patch }));
      if (!r.outdoor) notes.push("no GPS, so no weather");
      setWatchSummary(notes.join(" · "));
    } catch (e) {
      setWatchFile(null);
      setWatchSummary("");
      setWatchNote((e as Error).message);
    } finally {
      setWatchBusy(false);
    }
  }

  function submit() {
    const result = recordFromForm(f);
    if ("problems" in result) { setProblems(result.problems); setShowReps(true); }
    else { setProblems([]); save.mutate(result.record); }
  }

  const treadmill = f.surface === "Treadmill";
  const canNext = step === 0 ? !!f.date : step === 1 ? f.reps.length > 0 || !!workoutText.trim() : true;
  return (
    <>
      <Link to={`${base}${id ? `/sessions/${id}` : "/sessions"}`} className="mb-2 inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"><ArrowLeft size={13} /> {id ? "Session" : "Sessions"}</Link>
      <PageHeader title={id ? "Edit session" : "Log a session"} sub={`${f.date} ${f.period}${f.surface ? ` · ${f.surface}` : ""}${f.isRace ? " · Race" : ""}`} />

      <ol className="mb-5 grid grid-cols-3 gap-2">
        {STEPS.map((label, i) => (
          <li key={label}>
            <button type="button" onClick={() => (i <= 1 || f.reps.length > 0) && setStep(i)}
              className={cx("flex w-full items-center gap-2 border-t-2 pt-2 text-left text-[13px] transition",
                i === step ? "border-accent font-medium text-ink" : i < step ? "border-accent/50 text-ink-2" : "border-line text-ink-3")}>
              <span className={cx("flex size-5 shrink-0 items-center justify-center rounded-full text-[11px]",
                i < step ? "bg-accent text-white" : i === step ? "border border-accent text-accent" : "border border-line")}>
                {i < step ? <CheckIcon size={12} /> : i + 1}
              </span>
              <span className="truncate">{label}</span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <Panel>
          <div className="grid gap-5">
            <label className={cx("flex cursor-pointer items-center gap-3 rounded-lg border border-dashed px-4 py-3 transition hover:bg-hover",
              watchFile ? "border-accent/60" : "border-line")}>
              <Watch size={20} className="shrink-0 text-accent" />
              <span className="min-w-0 flex-1 text-[13px]">
                {watchBusy ? <span className="text-ink-2">Reading the file…</span> : watchFile ? (
                  <><span className="font-medium">{watchFile.name}</span><span className="block text-xs text-ink-3">{watchSummary}. The laps fill in times and heart rate in the next step.</span></>
                ) : (
                  <><span className="font-medium">Start from your watch file</span> <span className="text-ink-3">(optional)</span>
                    <span className="block text-xs text-ink-3">The .fit file of the activity (Garmin Connect: ⚙ → Export original; Coros, Polar, Suunto: export as FIT). Fills in date, weather, times and heart rate. The file isn't stored.</span></>
                )}
              </span>
              <span className="text-xs text-accent">{watchFile ? "Change" : "Choose file"}</span>
              <input type="file" accept=".fit,.FIT" className="sr-only" onChange={(e) => onWatchFile(e.target.files?.[0])} />
            </label>
            {watchNote && <p className="-mt-3 text-xs text-warn">{watchNote}</p>}
            {!id && <StravaNotice className="-mt-2" />}
            <div className="grid grid-cols-2 gap-3 sm:max-w-md">
              <Field label="Date"><Input type="date" value={f.date} onChange={(e) => set("date", e.target.value)} /></Field>
              <Field label="Time of day"><Chips label="Time of day" options={["AM", "PM"] as const} value={f.period} onChange={(v) => set("period", v)} /></Field>
            </div>
            <Field label="Where"><Chips label="Surface" options={SURFACES} value={f.surface} onChange={(v) => set("surface", v)} /></Field>
            <div className="grid gap-1">
              <Check className="self-start pb-0" checked={earlier} onChange={(e) => set("earlier", e.target.checked === autoEarlier ? null : e.target.checked)}
                label={<span>Hard session earlier today <span className="text-ink-3">(e.g. the morning part of a double threshold day; an easy run doesn't count)</span></span>} />
              <Check className="self-start pb-0" checked={f.isRace} onChange={(e) => set("isRace", e.target.checked)}
                label={<span>Race or all-out time trial <span className="text-ink-3">(left out of the analysis)</span></span>} />
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {treadmill ? (
                <Field label="Incline (%)"><Input type="number" step="0.5" value={f.incline} onChange={(e) => set("incline", e.target.value)} /></Field>
              ) : (
                <>
                  <Field label="Temperature (°C)"><Input type="number" step="1" value={f.temperature} onChange={(e) => set("temperature", e.target.value)} /></Field>
                  <Field label="Humidity (%)"><Input type="number" step="1" min="0" max="100" placeholder="optional" value={f.humidity} onChange={(e) => set("humidity", e.target.value)} /></Field>
                </>
              )}
              <Field label="Shoe">
                <Input list="shoe-list" value={f.shoe} onChange={(e) => set("shoe", e.target.value)} placeholder="e.g. Vaporfly 3" />
                <datalist id="shoe-list">{shoes?.shoes.filter((s) => !s.retired).map((s) => <option key={s.name} value={s.name} />)}</datalist>
              </Field>
              <Field label="Strava activity ID"><Input inputMode="numeric" placeholder="optional" value={f.strava} onChange={(e) => set("strava", e.target.value.replace(/\D/g, ""))} /></Field>
            </div>
            {f.surface === "Track" && !f.temperature && <p className="-mt-2 text-xs text-ink-3">A track session without a temperature counts as an indoor track.</p>}
          </div>
        </Panel>
      )}

      {step === 1 && (
        <Panel>
          <p className="mb-3 max-w-[70ch] text-[13px] text-ink-2">
            Type the workout as you ran it; the reps are created from it. Enter every rep, not only the tested ones: the pace of
            the reps before a measurement matters for the lactate.
          </p>
          <div className="mb-2 flex gap-2">
            <Input value={workoutText} onChange={(e) => setWorkoutText(e.target.value)} placeholder="4x1600m/60s + 4x400m/30s" autoFocus
              onKeyDown={(e) => e.key === "Enter" && fillFromWorkout()} spellCheck={false} className="font-mono text-[13px]" aria-label="Workout" />
            <Button onClick={() => fillFromWorkout()}>Create reps</Button>
          </div>
          <div className="mb-4 flex flex-wrap gap-1">
            {EXAMPLES.map((w) => (
              <button key={w} type="button" onClick={() => { setWorkoutText(w); fillFromWorkout(w); }}
                className="rounded border border-line px-1.5 py-0.5 font-mono text-[11px] text-ink-3 hover:text-ink">{w}</button>
            ))}
          </div>
          {f.reps.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {f.reps.map((r) => (
                <span key={r.key} className="rounded-md border border-line bg-page px-2 py-1 text-xs tabular-nums">
                  <span className="text-ink-3">{r.number}.</span> {r.distance ? `${r.distance} m` : r.time} <span className="text-ink-3">/ {r.rest || 0} s</span>
                </span>
              ))}
            </div>
          ) : (
            <button type="button" onClick={() => set("reps", [emptyRow(1, restType)])} className="text-[13px] text-accent hover:underline">or enter reps one by one</button>
          )}
          {watchNote && <p className={cx("mt-3 text-xs", watchNote.startsWith("Times") ? "text-ink-2" : "text-warn")}>{watchNote}</p>}
          <ErrorText>{problems.join(" ")}</ErrorText>
        </Panel>
      )}

      {step === 2 && (
        <div className="grid gap-4">
          <Panel title="Times and lactate" aside="lactate goes on the rep it was measured after" bodyClass="p-3 sm:p-4">
            <PacePreview reps={f.reps} />
            <QuickFill reps={f.reps} onChange={(reps) => { tracking.mark("quick"); set("reps", reps); }} />
            <button type="button" onClick={() => setShowReps(!showReps)} className="mb-1 text-[13px] text-accent sm:hidden">
              {showReps ? "Hide the single reps" : `Edit reps one by one (rest, rest type, ${f.reps.length} reps)`}
            </button>
            <div className={showReps ? "" : "hidden sm:block"}>
            <div className={`${REP_GRID} hidden border-b border-line pb-1 text-[11px] font-medium uppercase tracking-wide text-ink-3 sm:grid`}>
              <span>#</span><span>Distance m</span><span>Time</span><span className="text-right">Pace</span><span>Rest s</span>
              <span>Rest</span><span>HR</span><span>Lactate</span><span />
            </div>
            {f.reps.map((r) => {
              const t = parseTime(r.time), d = parseFloat(r.distance);
              return (
                <div key={r.key} className={`${REP_GRID} items-center border-b border-line py-1.5`}>
                  <Cell label="#"><input className={CELL} inputMode="numeric" value={r.number} onChange={(e) => setRep(r.key, { number: e.target.value })} aria-label="Rep number" /></Cell>
                  <Cell label="Distance (m)"><input className={CELL} inputMode="decimal" value={r.distance} onChange={(e) => setRep(r.key, { distance: e.target.value })} aria-label="Distance in meters" /></Cell>
                  <Cell label="Time"><input className={CELL} placeholder="m:ss" value={r.time} onChange={(e) => setRep(r.key, { time: e.target.value })} aria-label="Time" /></Cell>
                  <Cell label="Pace"><span className="block text-right text-[13px] text-ink-3 tabular-nums">{t && d > 0 ? pace((t / d) * 1000) : "–"}</span></Cell>
                  <Cell label="Rest (s)"><input className={CELL} inputMode="numeric" value={r.rest} onChange={(e) => setRep(r.key, { rest: e.target.value })} aria-label="Rest in seconds" /></Cell>
                  <Cell label="Rest type">
                    <select className={CELL} value={r.restType} onChange={(e) => setRep(r.key, { restType: e.target.value })} aria-label="Rest type">
                      {REST_TYPES.map((x) => <option key={x}>{x}</option>)}
                    </select>
                  </Cell>
                  <Cell label="HR"><input className={CELL} inputMode="numeric" value={r.hr} onChange={(e) => setRep(r.key, { hr: e.target.value })} aria-label="Average heart rate" /></Cell>
                  <Cell label="Lactate"><input className={cx(CELL, r.lactate && "border-[var(--series-2)] font-semibold")} inputMode="decimal" placeholder="mmol/L" value={r.lactate} onChange={(e) => setRep(r.key, { lactate: e.target.value })} aria-label="Lactate" /></Cell>
                  <button className="col-span-4 flex items-center justify-end gap-1 text-xs text-ink-3 hover:text-warn sm:col-span-1 sm:justify-center" aria-label="Remove rep"
                    onClick={() => set("reps", f.reps.filter((x) => x.key !== r.key))}><X size={15} /><span className="sm:hidden">Remove rep</span></button>
                </div>
              );
            })}
            <Button variant="ghost" className="mt-3" onClick={() => set("reps", [...f.reps, { ...emptyRow(f.reps.length + 1, restType), distance: f.reps.at(-1)?.distance ?? "", rest: f.reps.at(-1)?.rest ?? "" }])}>
              <Plus size={14} /> Add rep
            </Button>
            </div>
          </Panel>
          <Panel title="Notes">
            <textarea className="min-h-20 w-full rounded-md border border-line bg-card px-2.5 py-1.5 text-sm outline-none focus:border-accent" value={f.notes} onChange={(e) => set("notes", e.target.value)} aria-label="Notes" placeholder="How it felt, anything unusual (optional)" />
          </Panel>
          {problems.length > 0 && (
            <ul role="alert" className="list-disc rounded-md border border-line bg-card py-2 pr-3 pl-7 text-[13px] text-warn">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          )}
        </div>
      )}

      <div className="sticky bottom-16 z-10 mt-5 flex flex-wrap items-center gap-2 border-t border-line bg-page/95 py-3 backdrop-blur lg:bottom-0">
        {step > 0 && <Button variant="ghost" onClick={() => setStep(step - 1)}>Back</Button>}
        {step < 2 ? (
          <Button disabled={!canNext || watchBusy} onClick={async () => {
            if (step === 1 && workoutText && !f.reps.length && !(await fillFromWorkout())) return;
            setStep(step + 1);
          }}>Next</Button>
        ) : (
          <Button onClick={submit} disabled={save.isPending}>{save.isPending ? "Saving…" : id ? "Save changes" : "Save session"}</Button>
        )}
        <span className="flex-1" />
        {id && (
          <Button variant="danger" onClick={() => confirm("Delete this session? This can't be undone.") && remove.mutate()}><Trash2 size={14} /> Delete</Button>
        )}
      </div>
    </>
  );
}

/**
 * All values of a kind in one line, in rep order, as read off the watch's lap list after the run. Much quicker on a
 * phone than a field per rep. Edits in the rep fields below show up here (unless this line is being typed in).
 */
function QuickFill({ reps, onChange }: { reps: RepRow[]; onChange: (reps: RepRow[]) => void }) {
  const lines: { kind: QuickKind; label: string; placeholder: string; mode: "text" | "decimal" | "numeric" }[] = [
    { kind: "main", label: quickMainLabel(reps), placeholder: reps.some((r) => r.timed) ? "e.g. 2950 2980 3010" : "e.g. 3:20 3:19 3:17", mode: reps.some((r) => r.timed) && reps.every((r) => r.timed) ? "numeric" : "text" },
    { kind: "lactate", label: "Lactate (mmol/L)", placeholder: "e.g. - 1.8 - 2.3   (- = not measured)", mode: "text" },
    { kind: "hr", label: "Heart rate", placeholder: "optional, e.g. 162 166 169", mode: "text" },
  ];
  return (
    <div className="mb-4 grid gap-2 rounded-lg border border-line bg-page/60 p-3">
      <p className="text-xs text-ink-3">Type all values in rep order, separated by spaces, or fill the reps one by one below.</p>
      {lines.map((l) => <QuickLine key={l.kind} {...l} reps={reps} onChange={onChange} />)}
    </div>
  );
}

function QuickLine({ kind, label, placeholder, mode, reps, onChange }: {
  kind: QuickKind; label: string; placeholder: string; mode: "text" | "decimal" | "numeric"; reps: RepRow[]; onChange: (reps: RepRow[]) => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => quickText(reps, kind));
  // Follow changes made elsewhere (rep fields, watch file), but never rewrite the line while it is being typed in.
  useEffect(() => { if (document.activeElement !== ref.current) setText(quickText(reps, kind)); }, [reps, kind]);
  const count = text.split(/[\s;]+/).filter(Boolean).length;
  return (
    <label className="grid gap-1 sm:grid-cols-[10rem_minmax(0,1fr)_4.5rem] sm:items-center sm:gap-3">
      <span className="text-[13px] text-ink-2">{label}</span>
      <input ref={ref} className={cx(CELL, "font-mono")} value={text} placeholder={placeholder} inputMode={mode} spellCheck={false}
        autoCapitalize="off" autoCorrect="off" onChange={(e) => { setText(e.target.value); onChange(applyQuick(reps, kind, e.target.value)); }} />
      <span className={cx("text-xs tabular-nums", count > reps.length ? "text-warn" : "text-ink-3")}>
        {count > reps.length ? `${count} for ${reps.length} reps` : `${count} of ${reps.length}`}
      </span>
    </label>
  );
}

/** Pace of each rep as bars (faster = taller), lactate values on the measured reps. Updates while typing. */
function PacePreview({ reps }: { reps: RepRow[] }) {
  const items = reps.map((r) => {
    const t = parseTime(r.time), d = parseFloat(r.distance);
    const lac = parseFloat(r.lactate.replace(",", "."));
    return { n: r.number, pace: t && d > 0 ? (t / d) * 1000 : null, lactate: Number.isFinite(lac) ? lac : null };
  });
  const paces = items.map((i) => i.pace).filter((p): p is number => p != null);
  if (paces.length < 2) return null;
  const fast = Math.min(...paces), slow = Math.max(...paces);
  const span = Math.max(slow - fast, 8);
  const h = (p: number) => 22 + (58 * (slow + span * 0.15 - p)) / (span * 1.15);
  return (
    <div className="mb-4 flex h-[118px] items-end gap-1 overflow-x-auto border-b border-line pb-1" aria-label="Pace per rep">
      {items.map((it, i) => (
        <div key={i} className="flex min-w-7 flex-1 flex-col items-center justify-end gap-0.5" title={it.pace ? `Rep ${it.n}: ${pace(it.pace)}` : `Rep ${it.n}`}>
          {it.lactate != null && <span className="rounded bg-[var(--series-2)] px-1 text-[10px] font-semibold text-white tabular-nums">{it.lactate.toFixed(1)}</span>}
          {it.pace ? (
            <>
              <span className="text-[9.5px] text-ink-3 tabular-nums">{mmss(perUnit(it.pace))}</span>
              <div className="w-full max-w-9 rounded-t bg-[var(--series-1)]" style={{ height: h(it.pace), opacity: it.lactate != null ? 1 : 0.55 }} />
            </>
          ) : <div className="h-1 w-full max-w-9 rounded bg-[var(--grid)]" />}
          <span className="text-[10px] text-ink-3">{it.n}</span>
        </div>
      ))}
      <span className="sr-only">pace per {unit()}</span>
    </div>
  );
}
