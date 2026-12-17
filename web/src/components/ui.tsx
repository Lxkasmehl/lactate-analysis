import { Eye, EyeOff } from "lucide-react";
import { PanelFeedback } from "./Feedback";
import { useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from "react";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-lg border border-line bg-card p-4", className)}>{children}</div>;
}

export function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mb-12 scroll-mt-20">
      <h2 className="mb-2 text-base font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("mb-3 max-w-[78ch] text-[13px] leading-relaxed text-ink-2", className)}>{children}</p>;
}

export function Pill({ children }: { children: ReactNode }) {
  return <span className="inline-block whitespace-nowrap rounded-full border border-line px-2 text-xs text-ink-2">{children}</span>;
}

export function Muted({ children }: { children: ReactNode }) {
  return <span className="text-ink-3">{children}</span>;
}

export function Button({ variant = "primary", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "danger" }) {
  return (
    <button
      {...props}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-accent text-white hover:brightness-110",
        variant === "ghost" && "border border-line bg-card text-ink hover:bg-hover",
        variant === "danger" && "border border-line bg-card text-warn hover:bg-hover",
        className,
      )}
    />
  );
}

const fieldClass = "w-full rounded-md border border-line bg-card px-2.5 py-1.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-2 focus:ring-[var(--active)]";

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(fieldClass, props.className)} />;
}

/** Password field with a button to show what was typed (to catch typos, especially on phones). */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, "type">) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative flex">
      <input {...props} type={shown ? "text" : "password"} autoCapitalize="off" autoCorrect="off" spellCheck={false}
        className={cx(fieldClass, "w-full pr-10", props.className)} />
      <button type="button" onClick={() => setShown(!shown)} aria-label={shown ? "Hide password" : "Show password"} aria-pressed={shown}
        className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-ink-3 hover:text-ink">
        {shown ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </span>
  );
}

export const MIN_PASSWORD = 12;
export const PASSWORD_HINT = "At least 12 characters, not your name or common words. A few random words in a row work well.";

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(fieldClass, props.className)} />;
}

export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx("flex flex-col gap-1 text-xs text-ink-2", className)}>
      {label}
      {children}
    </label>
  );
}

export function Check({ label, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: ReactNode }) {
  return (
    <label className={cx("flex items-center gap-2 self-end pb-2 text-sm", className)}>
      <input type="checkbox" {...props} className="size-4 accent-[var(--accent)]" />
      {label}
    </label>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="text-sm text-warn">{children}</p> : null;
}

export function TableWrap({ children }: { children: ReactNode }) {
  return <div className="overflow-x-auto">{children}</div>;
}

export function Swatch({ color }: { color: string }) {
  return <span aria-hidden className="mr-1.5 inline-block size-2.5 rounded-full align-baseline" style={{ background: color }} />;
}

export function Spinner() {
  return <span aria-hidden className="inline-block size-4 animate-spin rounded-full border-2 border-line border-t-accent" />;
}

/** Page title row: title, optional subtitle, actions on the right. */
export function PageHeader({ title, sub, actions }: { title: ReactNode; sub?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
        {sub && <div className="mt-0.5 text-[13px] text-ink-3">{sub}</div>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/** A bordered block with a small header row. */
export function Panel({ title, aside, children, className, bodyClass }: { title?: ReactNode; aside?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cx("min-w-0 rounded-lg border border-line bg-card", className)}>
      {(title || aside) && (
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          <h2 className="text-[13px] font-semibold">{title}</h2>
          <div className="flex items-center gap-3">
            {aside && <div className="text-xs text-ink-3">{aside}</div>}
            {typeof title === "string" && <PanelFeedback panel={title} />}
          </div>
        </header>
      )}
      <div className={bodyClass ?? "p-4"}>{children}</div>
    </section>
  );
}

/** Key number: label on top, value, small line below. */
export function Stat({ label, value, sub, swatch }: { label: ReactNode; value: ReactNode; sub?: ReactNode; swatch?: string }) {
  return (
    <div className="min-w-0">
      <div className="flex items-center text-[11.5px] font-medium uppercase tracking-wide text-ink-3">{swatch && <Swatch color={swatch} />}{label}</div>
      <div className="mt-0.5 text-[26px] leading-tight font-semibold tracking-tight tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-ink-3 tabular-nums">{sub}</div>}
    </div>
  );
}

/** The explanation behind a number, folded away until wanted. */
export function Explain({ title = "How to read this", children, className }: { title?: string; children: ReactNode; className?: string }) {
  return (
    <details className={cx("group text-[13px] text-ink-2", className)}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-ink-3 hover:text-ink [&::-webkit-details-marker]:hidden">
        <span className="inline-block transition group-open:rotate-90">›</span>{title}
      </summary>
      <div className="mt-2 max-w-[78ch] space-y-2 leading-relaxed">{children}</div>
    </details>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-line px-4 py-8 text-center text-sm text-ink-3">{children}</div>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("animate-pulse rounded-md bg-[var(--grid)]", className)} />;
}
