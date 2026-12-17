import { Activity, ArrowLeft, Bug, CircleHelp, MessageCircle, FlaskConical, Lightbulb, MessageSquarePlus, MousePointerClick, Smartphone, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../api";
import { useQuery } from "@tanstack/react-query";
import { useConfig } from "../config";
import { Button, Check, ErrorText } from "./ui";

type Category = "other" | "usability" | "display" | "unclear" | "science" | "results" | "bug" | "idea";

const CATEGORIES: { key: Category; label: string; hint: string; icon: typeof Bug; prompt: string; expected?: string }[] = [
  { key: "other", label: "Just tell me", icon: MessageCircle,
    hint: "Anything at all, no need to pick a box",
    prompt: "What's on your mind? Half sentences are fine." },
  { key: "results", label: "My results don't fit", icon: Activity,
    hint: "Doesn't match your training, how you feel, your coach or a lab test",
    prompt: "Which number or chart, and what looks off about it?",
    expected: "What would you expect, and where from? (training, how it felt, your coach, a lab test with its values)" },
  { key: "science", label: "The science seems off", icon: FlaskConical,
    hint: "An assumption or method doesn't match what you know",
    prompt: "Which assumption or statement, and what's wrong with it?",
    expected: "What do you know instead? Sources welcome." },
  { key: "unclear", label: "I don't get it", icon: CircleHelp,
    hint: "A number, chart or word needs a better explanation",
    prompt: "What's unclear? What did you think it meant?" },
  { key: "usability", label: "Hard to use", icon: MousePointerClick,
    hint: "Something is fiddly, slow or confusing to do",
    prompt: "What were you trying to do, and what got in the way?" },
  { key: "display", label: "Looks wrong", icon: Smartphone,
    hint: "Cut off, overlapping or hard to read on your device",
    prompt: "What looks wrong, and where on the page?" },
  { key: "bug", label: "Something broke", icon: Bug,
    hint: "An error, a wrong value or something that doesn't work",
    prompt: "What happened, and what did you do right before?" },
  { key: "idea", label: "Idea or wish", icon: Lightbulb,
    hint: "Something you'd like the app to do",
    prompt: "What would help you?" },
];

interface FeedbackApi { open: (panel?: string, category?: Category) => void; operator: string | null }
const FeedbackContext = createContext<FeedbackApi | null>(null);

/** Null when feedback is off (e.g. for the app's operator): callers then show nothing. */
export const useFeedback = () => useContext(FeedbackContext);

/** Feedback button on every page and the dialog behind it; also gives panels their own feedback button. */
export function FeedbackProvider({ email, children }: { email: string; children: ReactNode }) {
  const { data: config } = useConfig();
  const { data: status } = useQuery({ queryKey: ["feedback", email], queryFn: () => api<{ enabled: boolean }>("/api/feedback"), staleTime: Infinity });
  const enabled = !!status?.enabled;
  const [state, setState] = useState<{ panel: string; category: Category | null } | null>(null);
  const open = useCallback((panel?: string, category?: Category) => setState({ panel: panel ?? "", category: category ?? null }), []);
  const operator = config?.operator?.name ?? null;
  const value = useMemo(() => (enabled ? { open, operator } : null), [enabled, open, operator]);
  return (
    <FeedbackContext.Provider value={value}>
      {children}
      {enabled && (
        <>
          <button type="button" onClick={() => open()}
            className="fixed right-4 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 flex items-center gap-2 rounded-full bg-accent px-4 py-2.5 text-sm font-medium text-white shadow-lg shadow-black/20 transition hover:brightness-110 lg:right-6 lg:bottom-6">
            <MessageSquarePlus size={18} /> Feedback
          </button>
          {state && <FeedbackDialog panel={state.panel} initial={state.category} operator={operator} onClose={() => setState(null)} />}
        </>
      )}
    </FeedbackContext.Provider>
  );
}

/** Small button for a panel header: feedback about exactly this block. */
export function PanelFeedback({ panel }: { panel: string }) {
  const fb = useFeedback();
  if (!fb) return null;
  return (
    <button type="button" onClick={() => fb.open(panel)} title={`Feedback on "${panel}"`} aria-label={`Feedback on ${panel}`}
      className="-my-1 -mr-2 flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs text-ink-3 hover:bg-hover hover:text-accent">
      <MessageSquarePlus size={14} /><span className="hidden sm:inline">Feedback</span>
    </button>
  );
}

function FeedbackDialog({ panel, initial, operator, onClose }: { panel: string; initial: Category | null; operator: string | null; onClose: () => void }) {
  const { pathname } = useLocation();
  const [category, setCategory] = useState<Category | null>(initial);
  const [message, setMessage] = useState("");
  const [expected, setExpected] = useState("");
  const [about, setAbout] = useState(panel);
  const [contact, setContact] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const page = useRef(pathname).current; // the page it was opened on
  const box = useRef<HTMLDivElement>(null);
  const cat = CATEGORIES.find((c) => c.key === category);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  useEffect(() => { box.current?.querySelector<HTMLElement>("textarea, button[data-first]")?.focus(); }, [category, sent]);

  const submit = async () => {
    if (!category || message.trim().length < 3) { setError("Please write a few words."); return; }
    setBusy(true);
    setError("");
    try {
      await api("/api/feedback", { method: "POST", json: {
        category, message, expected: cat?.expected ? expected : "", page, panel: about, contact_ok: contact,
        client: { width: window.innerWidth, height: window.innerHeight, touch: window.matchMedia("(hover: none) and (pointer: coarse)").matches,
                  theme: document.documentElement.dataset.theme ?? "light", browser: navigator.userAgent.slice(0, 300) },
      } });
      setSent(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 sm:items-center sm:p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="fb-title"
        className="max-h-[92vh] w-full overflow-y-auto rounded-t-xl border border-line bg-card p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl sm:max-w-lg sm:rounded-xl sm:pb-5">
        <div className="mb-4 flex items-start gap-2">
          {category && !sent && (
            <button type="button" onClick={() => setCategory(null)} aria-label="Back" className="-ml-1 rounded-md p-1 text-ink-3 hover:bg-hover hover:text-ink"><ArrowLeft size={18} /></button>
          )}
          <div className="flex-1">
            <h2 id="fb-title" className="text-base font-semibold tracking-tight">{sent ? "Thank you!" : cat ? cat.label : "Feedback"}</h2>
            {!sent && !cat && <p className="mt-0.5 text-[13px] text-ink-2">This app is new and every remark helps: small or big, about using it or about the numbers.</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 rounded-md p-1 text-ink-3 hover:bg-hover hover:text-ink"><X size={18} /></button>
        </div>

        {sent ? (
          <>
            <p className="mb-4 text-sm text-ink-2">Your feedback went straight to {operator ?? "the developer"}.{contact ? " You may get a reply by e-mail." : ""}</p>
            <div className="flex gap-2">
              <Button data-first onClick={onClose}>Done</Button>
              <Button variant="ghost" onClick={() => { setSent(false); setCategory(null); setMessage(""); setExpected(""); }}>Send more</Button>
            </div>
          </>
        ) : !cat ? (
          <div className="grid gap-2 sm:grid-cols-2">
            {CATEGORIES.map((c, i) => (
              <button key={c.key} type="button" data-first={i === 0 ? "" : undefined} onClick={() => setCategory(c.key)}
                className="flex items-start gap-3 rounded-lg border border-line px-3 py-2.5 text-left transition hover:border-accent hover:bg-hover">
                <c.icon size={18} className="mt-0.5 shrink-0 text-accent" />
                <span><span className="block text-sm font-medium">{c.label}</span><span className="block text-xs text-ink-3">{c.hint}</span></span>
              </button>
            ))}
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="flex flex-col gap-3">
            {about && (
              <div className="flex items-center gap-2 text-xs text-ink-2">
                About <span className="inline-flex items-center gap-1 rounded-full border border-line px-2 py-0.5">{about}
                  <button type="button" onClick={() => setAbout("")} aria-label="Not about this block" className="text-ink-3 hover:text-ink"><X size={12} /></button></span>
              </div>
            )}
            <label className="flex flex-col gap-1 text-xs text-ink-2">
              {cat.prompt}
              <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={5} maxLength={5000}
                className="rounded-md border border-line bg-card px-3 py-2 text-sm text-ink outline-none focus:border-accent" />
            </label>
            {cat.expected && (
              <label className="flex flex-col gap-1 text-xs text-ink-2">
                <span>{cat.expected} <span className="text-ink-3">(optional)</span></span>
                <textarea value={expected} onChange={(e) => setExpected(e.target.value)} rows={3} maxLength={3000}
                  className="rounded-md border border-line bg-card px-3 py-2 text-sm text-ink outline-none focus:border-accent" />
              </label>
            )}
            <Check label="You may reply to me by e-mail" checked={contact} onChange={(e) => setContact(e.target.checked)} className="self-start pb-0" />
            <p className="text-xs leading-relaxed text-ink-3">
              Goes privately to {operator ?? "the developer"}, together with the page you're on, your screen size and browser.
              {contact ? " With your name and e-mail address." : " Without your name or e-mail address."}{" "}
              <a href="/privacy" target="_blank" className="underline hover:text-ink">Privacy</a>
            </p>
            <ErrorText>{error}</ErrorText>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy}>{busy ? "Sending…" : "Send feedback"}</Button>
              <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

/** A big, friendly invitation to send feedback (overview and account page). With `dismissKey` it can be put away. */
export function FeedbackInvite({ dismissKey }: { dismissKey?: string }) {
  const fb = useFeedback();
  const storageKey = dismissKey ? `lactate.feedbackInvite.${dismissKey}` : null;
  const [hidden, setHidden] = useState(() => !!storageKey && localStorage.getItem(storageKey) === "hidden");
  if (!fb || hidden) return null;
  const hide = () => { if (storageKey) localStorage.setItem(storageKey, "hidden"); setHidden(true); };
  return (
    <section className="mb-5 rounded-lg border border-accent/40 bg-accent/5 p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <MessageSquarePlus size={22} className="mt-0.5 hidden shrink-0 text-accent sm:block" />
        <div className="min-w-0 flex-1">
          <h2 className="text-[15px] font-semibold">This app is brand new, and you're one of the first to use it.</h2>
          <p className="mt-1 max-w-[70ch] text-[13px] leading-relaxed text-ink-2">
            Whatever you notice, please tell {fb.operator ? fb.operator.split(" ")[0] : "me"}: something confusing, a number that
            doesn't match how you feel or what your coach or a lab test says, a chart that's annoying on your phone, an idea.
            Nothing is too small or too vague, half sentences are fine, and it takes 30 seconds.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button onClick={() => fb.open("", "other")}>Tell me what you think</Button>
            {storageKey && <Button variant="ghost" onClick={hide}>Later</Button>}
            <span className="text-xs text-ink-3">Or use the Feedback button at the bottom right, anytime.</span>
          </div>
        </div>
      </div>
    </section>
  );
}
