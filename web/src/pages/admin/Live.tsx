import { useQuery } from "@tanstack/react-query";
import { Link, useLocation } from "react-router-dom";
import { api } from "../../api";
import { Empty, Muted } from "../../components/ui";
import { APanel, Loading, ago, dateTime, type LiveData } from "./shared";

/** Who has the app open right now (a page view or a "still here" in the last 5 minutes), and the latest events. */
export function Live() {
  const { data, isLoading, error } = useQuery({
    queryKey: ["admin", "live"], queryFn: () => api<LiveData>("/api/admin/live"), refetchInterval: 10_000,
  });
  const { search } = useLocation();
  if (isLoading) return <Loading />;
  if (error || !data) return <Empty>Couldn't load: {(error as Error)?.message}</Empty>;
  const who = (name: string | null, id: string | null) =>
    id && name ? <Link to={`/admin/users/${id}${search}`} className="font-medium text-accent">{name}</Link> : <Muted>Visitor</Muted>;
  return (
    <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
      <APanel title={`Online now: ${data.online.length}`} aside="updates every 10 s" bodyClass="p-0">
        {data.online.length ? (
          <ul className="divide-y divide-[var(--border)] text-[13px]">
            {data.online.map((p, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 px-4 py-2">
                <span className="flex items-center gap-2">
                  <span aria-hidden className="inline-block size-2 rounded-full bg-[var(--good)]" />
                  {who(p.name, p.id)} <Muted>on {p.page}</Muted>
                </span>
                <span className="shrink-0 text-xs text-ink-3">{[p.device, p.place].filter(Boolean).join(" · ")} · since {ago(p.since)}</span>
              </li>
            ))}
          </ul>
        ) : <div className="p-4 text-[13px] text-ink-3">Nobody right now.</div>}
      </APanel>
      <APanel title="Latest events" aside="last 2 hours" bodyClass="p-0">
        {data.stream.length ? (
          <ul className="max-h-[70vh] divide-y divide-[var(--border)] overflow-y-auto text-[13px]">
            {data.stream.map((e, i) => (
              <li key={i} className="flex items-baseline justify-between gap-3 px-4 py-1.5">
                <span className="min-w-0 truncate">
                  {who(e.who, e.id)} <span className={e.kind === "view" ? "text-ink-2" : e.kind === "error" ? "text-warn" : "font-medium"}>{e.name}</span>
                </span>
                <span className="shrink-0 text-xs text-ink-3 tabular-nums">{[e.device, e.place].filter(Boolean).join(" · ")} · {dateTime(e.at)}</span>
              </li>
            ))}
          </ul>
        ) : <div className="p-4 text-[13px] text-ink-3">Quiet.</div>}
      </APanel>
    </div>
  );
}
