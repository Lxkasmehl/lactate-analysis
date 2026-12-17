import { Info } from "lucide-react";
import { useConfig } from "../config";

const cx = (...p: (string | false | undefined)[]) => p.filter(Boolean).join(" ");

/**
 * Why there is no Strava connection (yet), or why it is full. Strava's API rules since June 2026 limit new apps to
 * a handful of athletes, and a larger limit needs Strava's review, with no promised date.
 */
export function StravaNotice({ className }: { className?: string }) {
  const { data } = useConfig();
  const strava = data?.strava;
  if (!strava || strava.status === "open") return null;
  const text = strava.status === "full"
    ? `Strava connections are full: Strava lets new apps connect only ${strava.capacity} athletes. We've asked Strava for more and hope to open it up later. Until then, upload the .fit file from your watch; it has the same laps and heart rate.`
    : "No Strava connection yet: Strava's rules for new apps are strict, and we're waiting to hear back from Strava. Until then, upload the .fit file from your watch; it has the same laps and heart rate.";
  return (
    <p className={cx("flex gap-2 rounded-lg border border-line bg-hover/50 px-3 py-2 text-xs leading-relaxed text-ink-2", className)}>
      <Info size={14} className="mt-0.5 shrink-0 text-ink-3" aria-hidden />
      <span>{text}</span>
    </p>
  );
}
