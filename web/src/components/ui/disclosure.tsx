import type { ReactNode } from "react";
import { cx } from "@/lib/cx";
import { Icon } from "./icon";

/** More detail on request: a native <details>, so it works without script and with the keyboard. */
export function Disclosure({ summary, children, className, variant = "row", defaultOpen = false }: { summary: ReactNode; children: ReactNode; className?: string; variant?: "row" | "inline"; defaultOpen?: boolean }) {
  if (variant === "inline") {
    return (
      <details className={cx("group", className)} open={defaultOpen || undefined}>
        <summary className="inline-flex items-center gap-1 rounded text-[0.8125rem] font-medium text-accent hover:underline">
          {summary}
          <Icon name="chevronDown" size={14} className="transition-transform duration-200 group-open:rotate-180" />
        </summary>
        <div className="pt-2">{children}</div>
      </details>
    );
  }
  return (
    <details className={cx("group border-t border-rule", className)} open={defaultOpen || undefined}>
      <summary className="flex items-center justify-between gap-3 py-3 text-sm font-medium text-ink hover:text-accent">
        <span>{summary}</span>
        <Icon name="chevronDown" size={16} className="shrink-0 text-ink-3 transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <div className="pb-4">{children}</div>
    </details>
  );
}
