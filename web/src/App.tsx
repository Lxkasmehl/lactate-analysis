import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { NavLink, Navigate, Route, Routes, useParams } from "react-router-dom";
import { api, type Athlete, type User } from "./api";
import { useMe, useSetUser } from "./auth";
import { Spinner } from "./components/ui";
import { takeInvite } from "./config";
import { setUnit } from "./format";
import { Account, Consent } from "./pages/Account";
import { Analysis } from "./pages/Analysis";
import { AcceptInvite, Coaching, useLinks } from "./pages/Coaching";
import { Imprint, Privacy } from "./pages/Legal";
import { InviteSignedOut, Login } from "./pages/Login";
import { Footer, Forgot, Register, Reset, Verify } from "./pages/Public";
import { SessionEdit } from "./pages/SessionEdit";
import { Sessions } from "./pages/Sessions";
import type { Theme } from "./theme";

export function App({ theme, setTheme }: { theme: Theme; setTheme: (t: Theme) => void }) {
  const { data: user, isLoading, error } = useMe();
  if (isLoading) return <div className="p-8 text-ink-2"><Spinner /></div>;
  if (error) return <div className="p-8 text-warn">Can't reach the server: {(error as Error).message}</div>;
  if (!user) return <SignedOut />;
  setUnit(user.units);
  return <SignedIn user={user} theme={theme} setTheme={setTheme} />;
}

function SignedOut() {
  return (
    <Routes>
      <Route path="/register" element={<Register />} />
      <Route path="/verify" element={<Verify />} />
      <Route path="/forgot" element={<Forgot />} />
      <Route path="/reset" element={<Reset />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/imprint" element={<Imprint />} />
      <Route path="/coach-invite" element={<InviteSignedOut />} />
      <Route path="*" element={<Login />} />
    </Routes>
  );
}

function SignedIn({ user, theme, setTheme }: { user: User; theme: Theme; setTheme: (t: Theme) => void }) {
  const setUser = useSetUser();
  const { data } = useQuery({ queryKey: ["athletes"], queryFn: () => api<{ athletes: Athlete[] }>("/api/athletes") });
  const { data: links } = useLinks();
  const coaching = (data?.athletes.some((a) => !a.self) ?? false) || (links?.myAthletes.length ?? 0) > 0;
  // An invite opened before signing in (possibly before signing up) is accepted now.
  const [invite] = useState(takeInvite);
  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    setUser(null);
  }
  const link = ({ isActive }: { isActive: boolean }) =>
    `rounded-md px-2.5 py-1 text-sm ${isActive ? "bg-[var(--grid)] text-ink" : "text-ink-2 hover:text-ink"}`;
  return (
    <>
      <header className="sticky top-0 z-20 border-b border-line bg-card/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center gap-1 px-2 sm:gap-2 sm:px-4">
          <span className="mr-1 hidden font-semibold tracking-tight sm:mr-3 sm:inline">Lactate</span>
          <NavLink to="/" end className={link}>Analysis</NavLink>
          <NavLink to="/sessions" className={link}>Sessions</NavLink>
          {coaching && <NavLink to="/coaching" className={link}>Athletes</NavLink>}
          <span className="flex-1" />
          <NavLink to="/account" className={link}>Account</NavLink>
          <button onClick={logout} className="whitespace-nowrap rounded-md px-2.5 py-1 text-sm text-ink-2 hover:text-ink">Sign out</button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 pt-6 pb-10">
        <Routes>
          <Route path="/" element={invite ? <AcceptInvite token={invite} /> : <Own user={user}><Analysis athleteId={user.id} canEdit={user.healthDataConsent} /></Own>} />
          <Route path="/sessions" element={<Own user={user}><Sessions athleteId={user.id} canEdit={user.healthDataConsent} /></Own>} />
          <Route path="/sessions/:id" element={<SessionEdit athleteId={user.id} />} />
          <Route path="/coaching" element={<Coaching />} />
          <Route path="/athletes/:id" element={<AthleteRoute athletes={data?.athletes} />} />
          <Route path="/coach-invite" element={<AcceptInvite token={invite ?? undefined} />} />
          <Route path="/account" element={<Account user={user} theme={theme} setTheme={setTheme} />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/imprint" element={<Imprint />} />
          <Route path="/verify" element={<Navigate to="/" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        <Footer />
      </main>
    </>
  );
}

/** The user's own data: asks for consent first (coaches who only read others' data never see this). */
function Own({ user, children }: { user: User; children: ReactNode }) {
  return <>{!user.healthDataConsent && <Consent user={user} />}{children}</>;
}

function AthleteRoute({ athletes }: { athletes?: Athlete[] }) {
  const id = useParams().id!;
  const name = athletes?.find((a) => a.id === id)?.displayName;
  return (
    <>
      {name && <p className="mb-2 text-sm text-ink-3">Athlete: <strong className="text-ink">{name}</strong> · read only</p>}
      <Analysis key={id} athleteId={id} canEdit={false} />
    </>
  );
}
