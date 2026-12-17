import { useEffect, useRef } from "react";
import { useLocation } from "react-router-dom";

/** Counts page views for the operator's statistics (see the privacy policy): the path, the referring site on the
 * first view, language, time zone and screen width. No cookie and no storage in the browser; the server drops the
 * query string (which can hold tokens) and ids, and never stores the IP address or user agent. */
export function useTrackViews() {
  const { pathname } = useLocation();
  const first = useRef(true);
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (last.current === pathname) return; // StrictMode runs effects twice in development
    last.current = pathname;
    const body = {
      path: pathname,
      referrer: first.current ? document.referrer : "",
      lang: navigator.language ?? "",
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone ?? "",
      width: Math.round(window.innerWidth),
    };
    // Redirects (e.g. /insights → /insights/factors) settle first; only the page that stays is counted.
    const timer = window.setTimeout(() => {
      first.current = false;
      fetch("/api/t", { method: "POST", credentials: "same-origin", keepalive: true,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [pathname]);
}

export function TrackViews() {
  useTrackViews();
  return null;
}
