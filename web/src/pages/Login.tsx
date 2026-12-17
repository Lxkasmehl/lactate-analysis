import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, type User } from "../api";
import { passkeyLogin, useSetUser } from "../auth";
import { Button, Card, ErrorText, Field, Input, PasswordInput } from "../components/ui";
import { StravaNotice } from "../components/StravaNotice";
import { rememberInvite, useConfig } from "../config";
import { Footer, isUnverified, Unverified } from "./Public";

export function Login({ notice }: { notice?: string }) {
  const setUser = useSetUser();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [unverified, setUnverified] = useState(false);
  const { data: config } = useConfig();

  async function run(action: () => Promise<User>) {
    setBusy(true);
    setError("");
    setUnverified(false);
    try {
      setUser(await action());
    } catch (e) {
      if (isUnverified(e)) return setUnverified(true);
      const msg = (e as Error).message;
      // The browser's own passkey dialog was closed: not an error worth showing.
      setError(/NotAllowedError|aborted|cancel/i.test((e as Error).name + msg) ? "" : msg);
    } finally {
      setBusy(false);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    run(async () => (await api<{ user: User }>("/api/auth/login", { method: "POST", json: { email, password } })).user);
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4">
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">Lactate</h1>
      <p className="mb-6 text-sm text-ink-2">Threshold training from your own lactate data.</p>
      {notice && <Card className="mb-4"><p className="text-sm text-ink-2">{notice}</p></Card>}
      <Card>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="E-mail">
            <Input type="email" autoComplete="username webauthn" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password">
            <PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <ErrorText>{error}</ErrorText>
          {unverified && <Unverified email={email} />}
          <Button type="submit" disabled={busy}>Sign in</Button>
          <div className="my-1 text-center text-xs text-ink-3">or</div>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => run(passkeyLogin)}>Sign in with a passkey</Button>
        </form>
        <p className="mt-4 text-center text-sm"><Link className="text-accent" to="/forgot">Forgot your password?</Link></p>
      </Card>
      <StravaNotice className="mt-4" />
      {config?.registrationOpen && <p className="mt-4 text-sm text-ink-2">New here? <Link className="text-accent" to="/register">Create an account</Link></p>}
      <Footer />
    </main>
  );
}

/** Invite link opened while signed out: remember it, then sign in or sign up; App accepts it afterwards. */
export function InviteSignedOut() {
  const [params] = useSearchParams();
  useEffect(() => { const t = params.get("token"); if (t) rememberInvite(t); }, [params]);
  return <Login notice="An athlete invited you to see their lactate analysis as their coach. Sign in or create an account to accept." />;
}
