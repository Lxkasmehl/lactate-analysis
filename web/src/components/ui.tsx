import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("rounded-xl border border-line bg-card p-5", className)}>{children}</div>;
}

export function Section({ id, title, children }: { id?: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mb-12 scroll-mt-20">
      <h2 className="mb-2 text-xl font-semibold tracking-tight">{title}</h2>
      {children}
    </section>
  );
}

export function Note({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("mb-4 max-w-[75ch] text-[0.92rem] text-ink-2", className)}>{children}</p>;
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
        "inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
        variant === "primary" && "bg-accent text-white hover:brightness-110",
        variant === "ghost" && "border border-line text-ink hover:bg-[var(--grid)]",
        variant === "danger" && "border border-line text-warn hover:bg-[var(--grid)]",
        className,
      )}
    />
  );
}

const fieldClass = "w-full rounded-lg border border-line bg-card px-3 py-2 text-[0.95rem] text-ink outline-none focus:border-accent";

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(fieldClass, props.className)} />;
}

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
