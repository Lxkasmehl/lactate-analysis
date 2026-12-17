import { Activity, BarChart3, BookOpen, Calculator, CircleUser, LayoutDashboard, ListChecks, LogOut, Moon, Plus, Sun, Users } from "lucide-react";
import { FeedbackProvider } from "./components/Feedback";
import type { ReactNode } from "react";
import { Link, NavLink, useLocation, useMatch, useNavigate } from "react-router-dom";
import type { Athlete, User } from "./api";
import type { Theme } from "./theme";

const cx = (...p: (string | false | null | undefined)[]) => p.filter(Boolean).join(" ");

interface ShellProps {
  user: User;
  athletes: Athlete[];
  coaching: boolean;
  theme: Theme;
  setTheme: (t: Theme) => void;
  logout: () => void;
  children: ReactNode;
}

/** App frame: sidebar on wide screens, top bar + bottom tabs on phones. */
export function Shell({ user, athletes, coaching, theme, setTheme, logout, children }: ShellProps) {
  const m = useMatch("/athletes/:aid/*");
  const base = m ? `/athletes/${m.params.aid}` : "";
  const viewing = m ? athletes.find((a) => a.id === m.params.aid) : null;
  // Own data, or an athlete without an account whose data this coach enters.
  const canLog = m ? !!viewing?.managed : user.healthDataConsent;
  const logTo = `${base}/sessions/new`;
  const sections = [
    { to: base || "/", end: true, label: "Overview", icon: LayoutDashboard },
    { to: `${base}/sessions`, label: "Sessions", icon: ListChecks },
    { to: `${base}/planner`, label: "Planner", icon: Calculator },
    { to: `${base}/insights`, label: "Insights", icon: Activity },
  ];
  const others = athletes.filter((a) => !a.self);
  const toggleTheme = () => setTheme(theme === "dark" ? "light" : "dark");

  return (
    <FeedbackProvider email={user.email}>
    <div className="min-h-screen lg:grid lg:grid-cols-[232px_1fr]">
      {/* Sidebar */}
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-line bg-sidebar px-3 py-4 lg:flex">
        <Link to="/" className="mb-5 flex items-center gap-2 px-2 text-[15px] font-semibold tracking-tight">
          <Logo /> Lactate
        </Link>
        {coaching && <AthletePicker athletes={others} current={viewing?.id ?? null} />}
        {canLog && (
          <Link to={logTo} className="mb-4 flex items-center justify-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-[13px] font-medium text-white hover:brightness-110">
            <Plus size={15} /> Log session
          </Link>
        )}
        <nav className="flex flex-col gap-0.5">
          {sections.map((s) => <SideLink key={s.label} {...s} />)}
        </nav>
        {coaching && (
          <>
            <div className="mt-6 mb-1 px-2 text-[11px] font-medium uppercase tracking-wider text-ink-3">Coaching</div>
            <SideLink to="/coaching" label="Athletes" icon={Users} />
          </>
        )}
        {user.isAdmin && (
          <>
            <div className="mt-6 mb-1 px-2 text-[11px] font-medium uppercase tracking-wider text-ink-3">Operator</div>
            <SideLink to="/admin" label="Admin" icon={BarChart3} />
          </>
        )}
        <div className="flex-1" />
        <nav className="flex flex-col gap-0.5 border-t border-line pt-3">
          <SideLink to="/account" label="Account" icon={CircleUser} />
          <button onClick={toggleTheme} className={sideClass(false)}>
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />} {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
          <button onClick={logout} className={sideClass(false)}><LogOut size={16} /> Sign out</button>
          <div className="mt-2 truncate px-2 text-[11.5px] text-ink-3" title={user.email}>{user.email}</div>
        </nav>
      </aside>

      {/* Phone: top bar */}
      <header className="sticky top-0 z-20 flex h-12 items-center gap-2 border-b border-line bg-card/95 px-3 backdrop-blur lg:hidden">
        <Link to="/" className="flex items-center gap-1.5 font-semibold tracking-tight"><Logo /> Lactate</Link>
        {coaching && <AthletePicker athletes={others} current={viewing?.id ?? null} compact />}
        <span className="flex-1" />
        {user.isAdmin && (
          <NavLink to="/admin" aria-label="Admin" className={({ isActive }) => cx("rounded-md p-2 hover:bg-hover", isActive ? "text-accent" : "text-ink-2")}>
            <BarChart3 size={18} />
          </NavLink>
        )}
        <button onClick={toggleTheme} aria-label="Toggle dark mode" className="rounded-md p-2 text-ink-2 hover:bg-hover">
          {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
        </button>
        <NavLink to="/account" aria-label="Account" className={({ isActive }) => cx("rounded-md p-2 hover:bg-hover", isActive ? "text-accent" : "text-ink-2")}>
          <CircleUser size={18} />
        </NavLink>
      </header>

      <main className="min-w-0 px-4 pt-5 pb-40 sm:px-6 lg:px-8 lg:pt-7 lg:pb-24">
        {viewing && (
          <div className="mx-auto mb-4 flex max-w-6xl items-center gap-2 rounded-md border border-line bg-card px-3 py-2 text-[13px]">
            <BookOpen size={15} className="text-ink-3" /> Viewing <strong>{viewing.displayName}</strong>
            <span className="text-ink-3">{viewing.managed ? "· no account of their own, you enter their data" : "· read only"}</span>
          </div>
        )}
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>

      {/* Phone: bottom tabs */}
      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t border-line bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        {sections.slice(0, 2).map((s) => <TabLink key={s.label} {...s} />)}
        {canLog ? (
          <Link to={logTo} aria-label="Log session" className="flex items-center justify-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-accent text-white shadow-sm"><Plus size={20} /></span>
          </Link>
        ) : coaching ? <TabLink to="/coaching" label="Athletes" icon={Users} /> : <span />}
        {sections.slice(2).map((s) => <TabLink key={s.label} {...s} />)}
      </nav>
    </div>
    </FeedbackProvider>
  );
}

const sideClass = (active: boolean) =>
  cx("flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-[13px] transition",
    active ? "bg-active font-medium text-ink" : "text-ink-2 hover:bg-hover hover:text-ink");

function SideLink({ to, label, icon: Icon, end }: { to: string; label: string; icon: typeof Users; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => sideClass(isActive)}>
      <Icon size={16} /> {label}
    </NavLink>
  );
}

function TabLink({ to, label, icon: Icon, end }: { to: string; label: string; icon: typeof Users; end?: boolean }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => cx("flex flex-col items-center gap-0.5 py-2 text-[10.5px]", isActive ? "text-accent" : "text-ink-3")}>
      <Icon size={19} /> {label}
    </NavLink>
  );
}

/** Coaches switch between their own data and each athlete's. Keeps the section (sessions, insights, …). */
function AthletePicker({ athletes, current, compact }: { athletes: Athlete[]; current: string | null; compact?: boolean }) {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const section = pathname.replace(/^\/athletes\/[^/]+/, "").match(/^\/(sessions|planner|insights)(?=\/|$)/)?.[0] ?? "";
  return (
    <select
      aria-label="Whose data"
      value={current ?? ""}
      onChange={(e) => navigate(e.target.value ? `/athletes/${e.target.value}${section}` : section || "/")}
      className={cx("rounded-md border border-line bg-card text-[13px] text-ink outline-none focus:border-accent",
        compact ? "max-w-[9.5rem] px-1.5 py-1" : "mb-4 w-full px-2 py-1.5")}
    >
      <option value="">My data</option>
      {athletes.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}
    </select>
  );
}

/** Two rising curves: the 2.0 and 3.0 mmol/L series colors. */
export function Logo() {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
      <rect width="20" height="20" rx="5" fill="var(--accent)" opacity="0.14" />
      <path d="M3.5 15.5 C8 15 10 12 16.5 4.5" stroke="var(--series-1)" strokeWidth="2" fill="none" strokeLinecap="round" />
      <path d="M3.5 15.5 C9 14.5 12.5 13 16.5 9" stroke="var(--series-2)" strokeWidth="2" fill="none" strokeLinecap="round" />
    </svg>
  );
}
