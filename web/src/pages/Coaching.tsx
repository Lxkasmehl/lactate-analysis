import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Button, Card, ErrorText, Field, Input, Muted, Note, Section, Spinner } from "../components/ui";
import { pace } from "../format";

interface LinkItem { id: string; status: "pending" | "active"; name: string; email: string; since: string }
interface Links { myCoaches: LinkItem[]; myAthletes: LinkItem[] }
interface Band { median: number; lo95: number; hi95: number }
interface OverviewAthlete { id: string; name: string; lastSession: string | null; headline: string | null; current: Record<string, Band> | null }

export const useLinks = () => useQuery({ queryKey: ["links"], queryFn: () => api<Links>("/api/coaching/links") });

function useInvalidate() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ["links"] });
    qc.invalidateQueries({ queryKey: ["athletes"] });
    qc.invalidateQueries({ queryKey: ["overview"] });
  };
}

/** The coach's page: every athlete who shared their data, with the latest numbers. */
export function Coaching() {
  const { data, isLoading } = useQuery({ queryKey: ["overview"], queryFn: () => api<{ athletes: OverviewAthlete[] }>("/api/coaching/overview") });
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Athletes</h1>
      <Note>Athletes who share their analysis with you. You can read everything but change nothing.</Note>
      {isLoading ? <Spinner /> : data!.athletes.length === 0 ? (
        <Card className="mb-10 max-w-2xl"><Note className="mb-0">Nobody yet. Ask your athletes to send you an invite link (Account → Coaches), or ask them below.</Note></Card>
      ) : (
        <div className="mb-10 grid gap-3 sm:grid-cols-2">
          {data!.athletes.map((a) => (
            <Link key={a.id} to={`/athletes/${a.id}`} className="rounded-xl border border-line bg-card p-4 hover:border-accent">
              <div className="mb-1 font-semibold">{a.name}</div>
              {a.current ? (
                <div className="mb-1 text-sm tabular-nums">
                  2 mmol/L <strong>{pace(a.current["2.0"]?.median)}</strong> · 3 mmol/L <strong>{pace(a.current["3.0"]?.median)}</strong>
                </div>
              ) : <div className="mb-1 text-sm text-ink-3">No analysis yet</div>}
              <div className="text-xs text-ink-3">{a.lastSession ? `Last session ${a.lastSession}` : "No sessions yet"}</div>
            </Link>
          ))}
        </div>
      )}
      <AskAthlete />
    </>
  );
}

function AskAthlete() {
  const invalidate = useInvalidate();
  const { data } = useLinks();
  const [email, setEmail] = useState("");
  const [msg, setMsg] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    await api("/api/coaching/requests", { method: "POST", json: { email } });
    setMsg(`If ${email} has an account, they got your request and can accept it under Account.`);
    setEmail("");
    invalidate();
  }
  const pending = data?.myAthletes.filter((l) => l.status === "pending") ?? [];
  return (
    <Section title="Ask an athlete">
      <Card className="max-w-xl">
        <form onSubmit={submit} className="flex items-end gap-2">
          <Field label="Athlete's e-mail" className="flex-1"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
          <Button type="submit">Ask</Button>
        </form>
        {msg && <Note className="mt-3 mb-0">{msg}</Note>}
        {pending.length > 0 && <LinkList title="Waiting for an answer" items={pending} action="Withdraw" />}
      </Card>
    </Section>
  );
}

function LinkList({ title, items, action, accept }: { title: string; items: LinkItem[]; action: string; accept?: boolean }) {
  const invalidate = useInvalidate();
  const end = useMutation({ mutationFn: (id: string) => api(`/api/coaching/links/${id}`, { method: "DELETE" }), onSuccess: invalidate });
  const ok = useMutation({ mutationFn: (id: string) => api(`/api/coaching/links/${id}/accept`, { method: "POST" }), onSuccess: invalidate });
  return (
    <>
      <h3 className="mt-4 mb-1 text-sm font-semibold">{title}</h3>
      <ul className="divide-y divide-[var(--border)]">
        {items.map((l) => (
          <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
            <span>{l.name} <Muted>· {l.email}{l.status === "active" ? ` · since ${l.since}` : ""}</Muted></span>
            <span className="flex gap-2">
              {accept && <Button onClick={() => ok.mutate(l.id)}>Accept</Button>}
              <Button variant={accept ? "ghost" : "danger"} onClick={() => (accept || confirm(`${action}: ${l.name}?`)) && end.mutate(l.id)}>{action}</Button>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Account section for athletes: who sees my data, invite a coach. */
export function CoachesSection() {
  const { data } = useLinks();
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const invite = useMutation({
    mutationFn: () => api<{ url: string }>("/api/coaching/invites", { method: "POST" }),
    onSuccess: (r) => { setUrl(r.url); setCopied(false); },
  });
  const coaches = data?.myCoaches ?? [];
  const athletes = data?.myAthletes.filter((l) => l.status === "active") ?? [];
  return (
    <Section title="Coaches">
      <Note>A coach can read your sessions and analysis, never change them. You decide who, and can stop it at any time.</Note>
      <Card className="max-w-xl">
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => invite.mutate()} disabled={invite.isPending}>Create invite link</Button>
          <span className="text-xs text-ink-3">Works once, for 7 days.</span>
        </div>
        {url && (
          <div className="mt-3 flex gap-2">
            <Input readOnly value={url} onFocus={(e) => e.target.select()} aria-label="Invite link" className="flex-1" />
            <Button variant="ghost" onClick={() => navigator.clipboard.writeText(url).then(() => setCopied(true))}>{copied ? "Copied" : "Copy"}</Button>
          </div>
        )}
        {coaches.some((l) => l.status === "pending") && <LinkList title="Asking to coach you" items={coaches.filter((l) => l.status === "pending")} action="Decline" accept />}
        {coaches.some((l) => l.status === "active") && <LinkList title="Your coaches" items={coaches.filter((l) => l.status === "active")} action="Remove" />}
        {athletes.length > 0 && <LinkList title="Athletes you coach" items={athletes} action="Stop coaching" />}
      </Card>
    </Section>
  );
}

/** /coach-invite?token=… opened while signed in. */
export function AcceptInvite({ token }: { token?: string }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const invalidate = useInvalidate();
  const [error, setError] = useState("");
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    api<{ athlete: { id: string } }>("/api/coaching/invites/accept", { method: "POST", json: { token: token ?? params.get("token") ?? "" } })
      .then((r) => { invalidate(); navigate(`/athletes/${r.athlete.id}`, { replace: true }); })
      .catch((e: Error) => setError(e.message));
  });
  return error ? <Card className="max-w-xl"><ErrorText>{error}</ErrorText></Card> : <p className="text-ink-2"><Spinner /> Connecting…</p>;
}

