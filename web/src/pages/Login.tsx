import { useState, type FormEvent } from "react";
import { api, type User } from "../api";
import { passkeyLogin, useSetUser } from "../auth";
import { Button, Card, ErrorText, Field, Input } from "../components/ui";

export function Login() {
  const setUser = useSetUser();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<User>) {
    setBusy(true);
    setError("");
    try {
      setUser(await action());
    } catch (e) {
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
      <Card>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="E-mail">
            <Input type="email" autoComplete="username webauthn" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label="Password">
            <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
          </Field>
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={busy}>Sign in</Button>
          <div className="my-1 text-center text-xs text-ink-3">or</div>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => run(passkeyLogin)}>Sign in with a passkey</Button>
        </form>
      </Card>
    </main>
  );
}
