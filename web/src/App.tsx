import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, Route, Routes, useNavigate, useParams } from "react-router-dom";
import { api, type Athlete, type User } from "./api";
import { useMe, useSetUser } from "./auth";
import { Spinner } from "./components/ui";
import { takeInvite } from "./config";
import { setUnit } from "./format";
import { Account, Consent } from "./pages/Account";
import { Admin } from "./pages/admin/Admin";
import { AthleteArea } from "./pages/AthleteArea";
import { ScopeContext } from "./data";
import { Shell } from "./Shell";
import { AcceptInvite, Coaching, useLinks } from "./pages/Coaching";
import { Imprint, Privacy } from "./pages/Legal";
import { InviteSignedOut, Login } from "./pages/Login";
import { Footer, Forgot, Register, Reset, Verify } from "./pages/Public";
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
  const navigate = useNavigate();
  const { data } = useQuery({ queryKey: ["athletes"], queryFn: () => api<{ athletes: Athlete[] }>("/api/athletes") });
  const { data: links } = useLinks();
  const athletes = data?.athletes ?? [];
  const coaching = athletes.some((a) => !a.self) || (links?.myAthletes.length ?? 0) > 0;
  // An invite opened before signing in (possibly before signing up) is accepted now.
  const [invite] = useState(takeInvite);
  async function logout() {
    await api("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    navigate("/", { replace: true });
    setUser(null);
  }
  const own = { athleteId: user.id, base: "", canEdit: user.healthDataConsent, name: null };
  return (
    <Shell user={user} athletes={athletes} coaching={coaching} theme={theme} setTheme={setTheme} logout={logout}>
      <Routes>
        <Route path="/coaching/*" element={<div className="page-enter"><Coaching /></div>} />
        <Route path="/athletes/:id/*" element={data ? <CoachedArea athletes={athletes} /> : null} />
        <Route path="/coach-invite" element={<AcceptInvite token={invite ?? undefined} />} />
        <Route path="/account" element={<div className="page-enter"><Account user={user} logout={logout} /></div>} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/imprint" element={<Imprint />} />
        {user.isAdmin && <Route path="/admin/*" element={<Admin user={user} />} />}
        <Route path="/verify" element={<Navigate to="/" replace />} />
        <Route path="/*" element={invite ? <AcceptInvite token={invite} /> : (
          <ScopeContext.Provider value={own}>
            {!user.healthDataConsent && <Consent user={user} />}
            <AthleteArea />
          </ScopeContext.Provider>
        )} />
      </Routes>
      <Footer />
    </Shell>
  );
}

function CoachedArea({ athletes }: { athletes: Athlete[] }) {
  const id = useParams().id!;
  const athlete = athletes.find((a) => a.id === id);
  const name = athlete?.displayName ?? null;
  // A coach enters the data of athletes without an account; everyone else's is read only.
  const managed = !!athlete?.managed;
  return (
    <ScopeContext.Provider key={id} value={{ athleteId: id, base: `/athletes/${id}`, canEdit: managed, name, managed }}>
      <AthleteArea />
    </ScopeContext.Provider>
  );
}
