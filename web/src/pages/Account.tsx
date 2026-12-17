import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { LogOut } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { CoachesSection } from "./Coaching";
import { api, type Passkey, type User } from "../api";
import { passkeyRegister, useSetUser } from "../auth";
import { Button, Card, Check, ErrorText, Field, Input, Muted, Note, PageHeader, Section, Select, MIN_PASSWORD, PASSWORD_HINT, PasswordInput } from "../components/ui";
import { StravaNotice } from "../components/StravaNotice";
import { FeedbackInvite } from "../components/Feedback";
import { useThemeChoice, type ThemeChoice } from "../theme";

export function Account({ user, logout }: { user: User; logout: () => void }) {
  return (
    <>
      {/* On phones the sidebar (with its sign-out entry) is hidden, so the account page carries one. */}
      <PageHeader title="Account" sub={`Signed in as ${user.email}`}
        actions={<Button variant="ghost" className="lg:hidden" onClick={logout}><LogOut size={14} /> Sign out</Button>} />
      <FeedbackInvite />
      <Profile user={user} />
      <CoachesSection />
      <Section title="Connections">
        <Note>Sessions come in by hand, from your watch file (Log session, first step) or, for the operator, from Garmin.</Note>
        <StravaNotice className="max-w-[78ch]" />
      </Section>
      <Passkeys />
      <PasswordForm />
      <YourData />
    </>
  );
}

function Profile({ user }: { user: User }) {
  const [themeChoice, setThemeChoice] = useThemeChoice();
  const setUser = useSetUser();
  const [name, setName] = useState(user.displayName);
  const [error, setError] = useState("");
  async function save(patch: Partial<Pick<User, "displayName" | "units">>) {
    setError("");
    try {
      setUser((await api<{ user: User }>("/api/auth/me", { method: "PATCH", json: patch })).user);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  return (
    <Section title="Profile">
      <div className="grid max-w-xl gap-3 sm:grid-cols-[1fr_8rem_8rem]">
        <Field label="Name (shown to your coaches)">
          <Input value={name} maxLength={100} onChange={(e) => setName(e.target.value)} onBlur={() => name.trim() !== user.displayName && save({ displayName: name.trim() })} />
        </Field>
        <Field label="Units">
          <Select value={user.units} onChange={(e) => save({ units: e.target.value as User["units"] })}>
            <option value="km">km</option>
            <option value="mi">miles</option>
          </Select>
        </Field>
        <Field label="Theme">
          <Select value={themeChoice} onChange={(e) => setThemeChoice(e.target.value as ThemeChoice)}>
            <option value="system">Like the system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </Select>
        </Field>
      </div>
      <ErrorText>{error}</ErrorText>
    </Section>
  );
}

function YourData() {
  const setUser = useSetUser();
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [donate, setDonate] = useState(false);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  async function remove(e: FormEvent) {
    e.preventDefault();
    setError("");
    try {
      await api("/api/auth/delete-account", { method: "POST", json: { password, donateForResearch: donate } });
      navigate("/", { replace: true });
      setUser(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }
  return (
    <Section title="Your data">
      <Note>
        Everything the app stores about you, as a JSON file: account, sessions with every rep and lactate value, shoes, cycles,
        coach connections and the latest analysis. See the <a className="text-accent" href="/privacy">privacy policy</a>.
      </Note>
      <div className="mb-6"><a href="/api/auth/export" download className="inline-block rounded-md border border-line px-3 py-1.5 text-sm hover:border-accent">Download my data</a></div>
      <Card className="max-w-xl">
        <h3 className="mb-1 font-semibold">Delete account</h3>
        <Note>Deletes your account, all sessions, analyses and coach connections at once. This can't be undone; download your data first if you want to keep it.</Note>
        {!open ? <Button variant="danger" onClick={() => setOpen(true)}>Delete account…</Button> : (
          <form onSubmit={remove} className="flex flex-wrap items-end gap-2">
            <Check className="w-full self-start text-ink-2" checked={donate} onChange={(e) => setDonate(e.target.checked)}
              label="Keep my sessions anonymously for research (optional): reps, paces, heart rate, lactate and conditions, with only the month instead of the date. Nothing that names you." />
            <input type="email" autoComplete="username" hidden readOnly />
            <Field label="Your password to confirm" className="flex-1"><PasswordInput autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
            <Button type="submit" variant="danger">Delete everything</Button>
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
          </form>
        )}
        <ErrorText>{error}</ErrorText>
      </Card>
    </Section>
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
          <Field label="Current password"><PasswordInput autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
          <Field label="New password"><PasswordInput autoComplete="new-password" minLength={MIN_PASSWORD} required value={next} onChange={(e) => setNext(e.target.value)} /></Field>
          <p className="-mt-1 text-xs text-ink-3">{PASSWORD_HINT}</p>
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
    <Card className="mb-6 max-w-2xl border-accent/40">
      <h2 className="mb-2 text-base font-semibold">Your training data</h2>
      <Note>
        This app stores your lactate values, heart rate and workouts to analyze them. These count as health data. They are used
        only for your analysis, are visible only to you and to coaches you approve, and are never sold or shared. You can
        delete them at any time (Account → Delete account). Details in the <a className="text-accent" href="/privacy">privacy policy</a>. {user.email && <>Signed in as {user.email}.</>}
      </Note>
      <Button onClick={agree}>I agree that my training data is stored and analyzed</Button>
      <ErrorText>{error}</ErrorText>
    </Card>
  );
}
