import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { api, type Passkey, type User } from "../api";
import { passkeyRegister, useSetUser } from "../auth";
import { Button, Card, ErrorText, Field, Input, Muted, Note, Section, Select } from "../components/ui";
import type { Theme } from "../theme";

export function Account({ user, theme, setTheme }: { user: User; theme: Theme; setTheme: (t: Theme) => void }) {
  return (
    <>
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">Account</h1>
      <Section title="Display">
        <div className="grid max-w-md grid-cols-2 gap-3">
          <Field label="Theme">
            <Select value={theme} onChange={(e) => setTheme(e.target.value as Theme)}>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </Select>
          </Field>
        </div>
      </Section>
      <Passkeys />
      <PasswordForm />
      <Section title="Signed in as">
        <Note>{user.email}</Note>
      </Section>
    </>
  );
}

function Passkeys() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["passkeys"], queryFn: () => api<{ passkeys: Passkey[] }>("/api/auth/passkeys") });
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const add = useMutation({
    mutationFn: () => passkeyRegister(name || "Passkey"),
    onSuccess: () => { setName(""); setError(""); qc.invalidateQueries({ queryKey: ["passkeys"] }); },
    onError: (e: Error) => setError(/NotAllowedError/.test(e.name) ? "" : e.message),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api(`/api/auth/passkeys/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["passkeys"] }),
  });
  return (
    <Section title="Passkeys">
      <Note>Sign in with your fingerprint, face or password manager instead of the password. A passkey only works on this site, so it can't be phished.</Note>
      <Card className="max-w-xl">
        {data?.passkeys.length ? (
          <ul className="mb-4 divide-y divide-[var(--border)]">
            {data.passkeys.map((k) => (
              <li key={k.id} className="flex items-center justify-between py-2 text-sm">
                <span>{k.name} <Muted>· added {k.created}{k.lastUsed ? ` · last used ${k.lastUsed}` : ""}</Muted></span>
                <Button variant="danger" onClick={() => confirm(`Remove passkey "${k.name}"?`) && remove.mutate(k.id)}>Remove</Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-sm text-ink-3">No passkeys yet.</p>
        )}
        <div className="flex items-end gap-2">
          <Field label="Name (e.g. Phone, Bitwarden)" className="flex-1">
            <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Button onClick={() => add.mutate()} disabled={add.isPending}>Add passkey</Button>
        </div>
        <ErrorText>{error}</ErrorText>
      </Card>
    </Section>
  );
}

function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState("");
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setMsg(""); setError("");
    try {
      await api("/api/auth/password", { method: "POST", json: { current, new: next } });
      setCurrent(""); setNext("");
      setMsg("Password changed. Other devices are signed out.");
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Section title="Password">
      <Card className="max-w-xl">
        <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
          <input type="email" autoComplete="username" hidden readOnly />
          <Field label="Current password"><Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="New password (10+ characters)"><Input type="password" autoComplete="new-password" minLength={10} required value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          <div className="sm:col-span-2 flex items-center gap-3">
            <Button type="submit">Change password</Button>
            {msg && <span className="text-sm text-good">{msg}</span>}
            <ErrorText>{error}</ErrorText>
          </div>
        </form>
      </Card>
    </Section>
  );
}

export function Consent({ user }: { user: User }) {
  const setUser = useSetUser();
  const [error, setError] = useState("");
  async function agree() {
    try {
      setUser((await api<{ user: User }>("/api/auth/me", { method: "PATCH", json: { healthDataConsent: true } })).user);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Card className="mb-8 max-w-2xl">
      <h2 className="mb-2 text-lg font-semibold">Your training data</h2>
      <Note>
        This app stores your lactate values, heart rate and workouts to analyze them. These count as health data. They are used
        only for your analysis, are visible only to you and to coaches you invite, and are never sold or shared. You can
        delete them at any time. {user.email && <>Signed in as {user.email}.</>}
      </Note>
      <Button onClick={agree}>I agree that my training data is stored and analyzed</Button>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
