import type { ReactNode } from "react";
import { cx } from "@/lib/cx";

/** The top of every screen: a small label, the title, one line on what the screen is for. */
export function PageHeader({ eyebrow, title, intro, actions, className }: { eyebrow?: ReactNode; title: ReactNode; intro?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <header className={cx("flex flex-col gap-5 pb-8 md:flex-row md:items-end md:justify-between", className)}>
      <div className="min-w-0 max-w-3xl space-y-3">
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h1 className="text-[2.125rem] leading-[1.08] sm:text-[2.625rem]">{title}</h1>
        {intro && <div className="max-w-[62ch] text-[1.0625rem] leading-7 text-ink-2">{intro}</div>}
      </div>
      {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  );
}

/**
 * A part of a screen. On wide screens the heading sits in its own column, like a report, so a
 * screen reads as one document instead of a pile of boxes.
 */
export function Section({ title, description, children, id, aside, className, wide = false }: { title: ReactNode; description?: ReactNode; children: ReactNode; id?: string; aside?: ReactNode; className?: string; wide?: boolean }) {
  return (
    <section id={id} className={cx("scroll-mt-24 border-t border-rule pt-7", wide ? "space-y-5" : "grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10", className)}>
      <div className={cx("min-w-0 space-y-2", !wide && "lg:sticky lg:top-24 lg:self-start")}>
        <h2 className="text-[1.375rem] leading-7">{title}</h2>
        {description && <div className="text-sm leading-6 text-ink-2">{description}</div>}
        {aside}
      </div>
      <div className="min-w-0 space-y-5">{children}</div>
    </section>
  );
}

/** A bordered surface for a form, a chart or a figure that needs its own frame. */
export function Panel({ title, subtitle, actions, children, className, padded = true, as: Tag = "section" }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode; className?: string; padded?: boolean; as?: "section" | "div" }) {
  return (
    <Tag className={cx("rounded-lg border border-rule bg-surface", padded && "p-5 sm:p-6", className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            {title && <h3 className="font-sans text-base font-semibold tracking-normal">{title}</h3>}
            {subtitle && <p className="text-sm leading-6 text-ink-2">{subtitle}</p>}
          </div>
          {actions && <div className="flex shrink-0 flex-wrap gap-2">{actions}</div>}
        </div>
      )}
      {children}
    </Tag>
  );
}

export function Stat({ label, value, sub, tone, className, size = "md" }: { label: ReactNode; value: ReactNode; sub?: ReactNode; tone?: "good"; className?: string; size?: "md" | "lg" }) {
  return (
    <div className={cx("min-w-0 space-y-1", className)}>
      <p className="text-sm text-ink-2">{label}</p>
      <p className={cx("figure leading-none", size === "lg" ? "text-[2.75rem] sm:text-[3.25rem]" : "text-[1.875rem]", tone === "good" && "text-good")}>{value}</p>
      {sub && <p className="text-sm leading-5 text-ink-3">{sub}</p>}
    </div>
  );
}

/** Headline figures in a row, divided by hairlines, between two rules. */
export function StatRow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cx("grid gap-y-6 border-y border-rule py-6 sm:grid-cols-3 sm:gap-x-0 sm:[&>*+*]:border-l sm:[&>*+*]:border-rule sm:[&>*+*]:pl-6 sm:[&>*]:pr-6", className)}>
      {children}
    </div>
  );
}

export function Footnote({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cx("text-[0.8125rem] leading-5 text-ink-3", className)}>{children}</p>;
}

export function Badge({ children, tone = "neutral", className }: { children: ReactNode; tone?: "neutral" | "good" | "warn" | "bad" | "accent" | "sun"; className?: string }) {
  const tones = {
    neutral: "bg-sunken text-ink-2",
    good: "bg-good-soft text-good",
    warn: "bg-warn-soft text-warn-ink",
    bad: "bg-bad-soft text-bad",
    accent: "bg-accent-soft text-accent",
    sun: "bg-sun-soft text-sun-ink",
  };
  return <span className={cx("inline-flex h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded-[4px] px-2 text-xs font-medium", tones[tone], className)}>{children}</span>;
}
