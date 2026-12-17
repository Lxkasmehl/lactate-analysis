import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

/** Usage statistics for the operator (see the privacy policy). No cookie and no storage in the browser; the server
 * keeps only campaign parameters (utm_*, ref) of the query string, replaces ids in paths and never stores the IP
 * address or user agent. */

function send(body: Record<string, unknown>) {
  fetch("/api/t", {
    method: "POST", credentials: "same-origin", keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: location.pathname, ...body }),
  }).catch(() => undefined);
}

/** Something happened that a page view doesn't show (a step in a form, an error). Props: flags and numbers only. */
export function track(event: string, props?: Record<string, string | number | boolean | null>) {
  send({ event, props });
}

export function useTrackViews() {
  const { pathname, search } = useLocation();
  const first = useRef(true);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (last.current === pathname) return; // StrictMode runs effects twice in development
    last.current = pathname;
    const body = {
      path: pathname,
      search: first.current ? search : "",
      referrer: first.current ? document.referrer : "",
      lang: navigator.language ?? "",
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
      width: Math.round(window.innerWidth),
    };
    // Redirects (e.g. /insights → /insights/factors) settle first; only the page that stays is counted.
    const timer = window.setTimeout(() => {
      first.current = false;
      send(body);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [pathname, search]);
}

/** "Still here" once a minute while the tab is visible, for the live view (not stored). */
function usePresence() {
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") track("ping");
    }, 60_000);
    return () => window.clearInterval(timer);
  }, []);
}

/** Script errors in the browser, at most a few per page load. */
function useErrors() {
  useEffect(() => {
    let sent = 0;
    const report = (message: string, source?: string) => {
      if (sent++ >= 5 || !message) return;
      track("error.js", { message: message.slice(0, 300), source: (source ?? "").replace(location.origin, "").slice(0, 200) });
    };
    const onError = (e: ErrorEvent) => report(e.message, e.filename ? `${e.filename}:${e.lineno}` : undefined);
    const onRejection = (e: PromiseRejectionEvent) => {
      const reason = e.reason as { message?: string; status?: number } | undefined;
      if (reason && typeof reason.status === "number") return; // API errors are counted on the server
      report(reason?.message ?? String(e.reason));
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
}

export function TrackViews() {
  useTrackViews();
  usePresence();
  useErrors();
  return null;
}

/** The session form's steps for the funnel: opened, each step, saved or left, with which helpers and how long. */
export function useFormTracking(isNew: boolean, step: number) {
  const mode = isNew ? "new" : "edit";
  const state = useRef({ start: Date.now(), maxStep: step, saved: false, watch: false, quick: false, text: false });
  useEffect(() => {
    const s = state.current;
    track("form.open", { mode });
    return () => {
      if (!s.saved) track("form.abandoned", { mode, step: s.maxStep, seconds: Math.round((Date.now() - s.start) / 1000) });
    };
  }, [mode]);
  useEffect(() => {
    const s = state.current;
    if (step > s.maxStep) {
      s.maxStep = step;
      track("form.step", { mode, step });
    }
  }, [step, mode]);
  return {
    mark(helper: "watch" | "quick" | "text") { state.current[helper] = true; },
    saved() {
      const s = state.current;
      s.saved = true;
      track("form.saved", { mode, seconds: Math.round((Date.now() - s.start) / 1000), watch: s.watch, quick: s.quick, text: s.text, step: s.maxStep });
    },
  };
}
