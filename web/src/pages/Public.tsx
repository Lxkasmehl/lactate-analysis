import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, ApiError, type User } from "../api";
import { useSetUser } from "../auth";
import { peekInvite, rememberInvite, useConfig } from "../config";
import { Button, Card, Check, ErrorText, Field, Input, Note, Select, Spinner, MIN_PASSWORD, PASSWORD_HINT, PasswordInput } from "../components/ui";
import { StravaNotice } from "../components/StravaNotice";

export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4 py-10">
      <Link to="/" className="mb-1 text-2xl font-semibold tracking-tight">Lactate</Link>
      <p className="mb-6 text-sm text-ink-2">Threshold training from your own lactate data.</p>
      {children}
      <Footer />
    </main>
  );
}

export function Footer() {
  return (
    <footer className="mt-10 flex gap-4 text-xs text-ink-3">
      <Link to="/privacy" className="hover:text-ink">Privacy</Link>
      <Link to="/imprint" className="hover:text-ink">Contact</Link>
    </footer>
  );
}

const token = (p: URLSearchParams) => p.get("token") ?? "";

export function Register() {
  const { data: config } = useConfig();
  const [f, setF] = useState({ email: "", password: "", displayName: "", units: "km", acceptPrivacy: false });
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  if (config && !config.registrationOpen)
    return <PublicShell><Card><Note className="mb-0">Sign-up isn't open yet. <Link className="text-accent" to="/">Sign in</Link></Note></Card></PublicShell>;
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await api("/api/auth/register", { method: "POST", json: { ...f, invite: peekInvite() ?? undefined } });
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (sent)
    return (
      <PublicShell>
        <Card>
          <h1 className="mb-2 text-lg font-semibold">Check your inbox</h1>
          <Note className="mb-0">We sent a link to <strong>{f.email}</strong>. Open it to confirm your address and sign in. No mail after a few minutes? Look in the spam folder.</Note>
        </Card>
      </PublicShell>
    );
  return (
    <PublicShell>
      <Card>
        <h1 className="mb-3 text-lg font-semibold">Create an account</h1>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="E-mail"><Input type="email" autoComplete="username" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Password"><PasswordInput autoComplete="new-password" minLength={MIN_PASSWORD} required value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
          <p className="-mt-1 text-xs text-ink-3">{PASSWORD_HINT}</p>
          <div className="grid grid-cols-[1fr_7rem] gap-3">
            <Field label="Name (shown to your coach)"><Input autoComplete="name" maxLength={100} value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></Field>
            <Field label="Units">
              <Select value={f.units} onChange={(e) => setF({ ...f, units: e.target.value })}>
                <option value="km">km</option><option value="mi">miles</option>
              </Select>
            </Field>
          </div>
          <Check className="self-start text-ink-2" required checked={f.acceptPrivacy} onChange={(e) => setF({ ...f, acceptPrivacy: e.target.checked })}
            label={<span>I have read the <Link className="text-accent" to="/privacy" target="_blank">privacy policy</Link>.</span>} />
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={busy}>Create account</Button>
        </form>
      </Card>
      <StravaNotice className="mt-4" />
      <p className="mt-4 text-sm text-ink-2">Already have one? <Link className="text-accent" to="/">Sign in</Link></p>
    </PublicShell>
  );
}

/** Opens a link from a mail exactly once (React may run effects twice in development). */
function useOnce(fn: () => void) {
  const done = useRef(false);
  useEffect(() => {
    if (done.current) return;
    done.current = true;
    fn();
  });
}

export function Verify() {
  const [params] = useSearchParams();
  const setUser = useSetUser();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  useOnce(() => {
    // A coach invite from the sign-up travels in the link; App accepts it once signed in.
    const invite = params.get("invite");
    if (invite) rememberInvite(invite);
    api<{ user: User }>("/api/auth/verify", { method: "POST", json: { token: token(params) } })
      .then((r) => { setUser(r.user); navigate("/", { replace: true }); })
      .catch((e: Error) => setError(e.message));
  });
  return (
    <PublicShell>
      <Card>{error ? <><ErrorText>{error}</ErrorText><ResendForm /></> : <p className="text-ink-2"><Spinner /> Confirming your address…</p>}</Card>
    </PublicShell>
  );
}

function ResendForm() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    await api("/api/auth/resend-verification", { method: "POST", json: { email } });
    setSent(true);
  }
  if (sent) return <Note className="mt-3 mb-0">If that address has an unconfirmed account, a new link is on its way.</Note>;
  return (
    <form onSubmit={submit} className="mt-3 flex items-end gap-2">
      <Field label="Send a new link to" className="flex-1"><Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Button type="submit" variant="ghost">Send</Button>
    </form>
  );
}

export function Unverified({ email }: { email: string }) {
  const [sent, setSent] = useState(false);
  return (
    <Note className="mb-0">
      Please confirm your address first: open the link we mailed you.{" "}
      {sent ? "A new link is on its way." : (
        <button type="button" className="text-accent" onClick={() => api("/api/auth/resend-verification", { method: "POST", json: { email } }).then(() => setSent(true))}>
          Send it again
        </button>
      )}
    </Note>
  );
}

export function Forgot() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      await api("/api/auth/forgot", { method: "POST", json: { email } });
      setSent(true);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <PublicShell>
      <Card>
        <h1 className="mb-3 text-lg font-semibold">Reset your password</h1>
        {sent ? <Note className="mb-0">If <strong>{email}</strong> has an account, a link to choose a new password is on its way. It works for 2 hours.</Note> : (
          <form onSubmit={submit} className="flex flex-col gap-3">
            <Field label="E-mail"><Input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
            <ErrorText>{error}</ErrorText>
            <Button type="submit">Send link</Button>
          </form>
        )}
      </Card>
      <p className="mt-4 text-sm"><Link className="text-accent" to="/">Back to sign in</Link></p>
    </PublicShell>
  );
}

export function Reset() {
  const [params] = useSearchParams();
  const setUser = useSetUser();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const r = await api<{ user: User }>("/api/auth/reset", { method: "POST", json: { token: token(params), password } });
      setUser(r.user);
      navigate("/", { replace: true });
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <PublicShell>
      <Card>
        <h1 className="mb-3 text-lg font-semibold">Choose a new password</h1>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <input type="email" autoComplete="username" hidden readOnly />
          <Field label="New password"><PasswordInput autoComplete="new-password" minLength={MIN_PASSWORD} required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          <p className="-mt-1 text-xs text-ink-3">{PASSWORD_HINT}</p>
          <ErrorText>{error}</ErrorText>
          <Button type="submit">Save and sign in</Button>
        </form>
        <Note className="mt-3 mb-0">This signs you out everywhere else.</Note>
      </Card>
    </PublicShell>
  );
}

export const isUnverified = (e: unknown) => e instanceof ApiError && e.status === 403 && e.message === "unverified";
