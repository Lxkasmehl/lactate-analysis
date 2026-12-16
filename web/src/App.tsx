import { useQuery } from "@tanstack/react-query";
import { NavLink, Navigate, Route, Routes, useParams } from "react-router-dom";
import { api, type Athlete, type User } from "./api";
import { useMe, useSetUser } from "./auth";
import { Spinner } from "./components/ui";
import { Account, Consent } from "./pages/Account";
import { Analysis } from "./pages/Analysis";
import { Login } from "./pages/Login";
import { SessionEdit } from "./pages/SessionEdit";
import { Sessions } from "./pages/Sessions";
import type { Theme } from "./theme";

export function App({ theme, setTheme }: { theme: Theme; setTheme: (t: Theme) => void }) {
  const { data: user, isLoading, error } = useMe();
  if (isLoading) return <div className="p-8 text-ink-2"><Spinner /></div>;
  if (error) return <div className="p-8 text-warn">Can't reach the server: {(error as Error).message}</div>;
  if (!user) return <Login />;
  return <SignedIn user={user} theme={theme} setTheme={setTheme} />;
}

function SignedIn({ user, theme, setTheme }: { user: User; theme: Theme; setTheme: (t: Theme) => void }) {
  const setUser = useSetUser();
  const { data } = useQuery({ queryKey: ["athletes"], queryFn: () => api<{ athletes: Athlete[] }>("/api/athletes") });
  const others = data?.athletes.filter((a) => !a.self) ?? [];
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
          {others.map((a) => <NavLink key={a.id} to={`/athletes/${a.id}`} className={link}>{a.displayName}</NavLink>)}
          <span className="flex-1" />
          <NavLink to="/account" className={link}>Account</NavLink>
          <button onClick={logout} className="whitespace-nowrap rounded-md px-2.5 py-1 text-sm text-ink-2 hover:text-ink">Sign out</button>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 pt-6 pb-20">
        {!user.healthDataConsent && <Consent user={user} />}
        <Routes>
          <Route path="/" element={<Analysis athleteId={user.id} canEdit={user.healthDataConsent} />} />
          <Route path="/sessions" element={<Sessions athleteId={user.id} canEdit={user.healthDataConsent} />} />
          <Route path="/sessions/:id" element={<SessionEdit athleteId={user.id} />} />
          <Route path="/athletes/:id" element={<AthleteRoute />} />
          <Route path="/account" element={<Account user={user} theme={theme} setTheme={setTheme} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
    </>
  );
}

function AthleteRoute() {
  const id = useParams().id!;
  return <Analysis key={id} athleteId={id} canEdit={false} />;
}
