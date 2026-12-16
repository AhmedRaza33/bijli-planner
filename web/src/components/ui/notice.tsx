import type { ReactNode } from "react";
import { ApiError } from "@/lib/api/client";
import { cx } from "@/lib/cx";
import { Button } from "./button";
import { Icon, type IconName } from "./icon";

export type Tone = "info" | "warning" | "critical" | "good";

const TONE: Record<Tone, { icon: IconName; label: string; box: string; mark: string }> = {
  info: { icon: "info", label: "Note", box: "bg-surface-2 border-rule", mark: "text-accent" },
  warning: { icon: "warning", label: "Warning", box: "bg-warn-soft border-warn-mark/40", mark: "text-warn-ink" },
  critical: { icon: "critical", label: "Problem", box: "bg-bad-soft border-bad-mark/40", mark: "text-bad" },
  good: { icon: "good", label: "Good", box: "bg-good-soft border-good-mark/35", mark: "text-good" },
};

/** A message with its meaning in the icon, its label (for screen readers) and the colour. */
export function Notice({ tone = "info", title, children, className, action }: { tone?: Tone; title?: ReactNode; children?: ReactNode; className?: string; action?: ReactNode }) {
  const t = TONE[tone];
  return (
    <div role={tone === "critical" ? "alert" : undefined} className={cx("flex gap-3 rounded-md border px-4 py-3 text-[0.9375rem] leading-6", t.box, className)}>
      <span className={cx("mt-0.5 shrink-0", t.mark)}>
        <Icon name={t.icon} size={18} title={t.label} />
      </span>
      <div className="min-w-0 flex-1 space-y-1">
        {title && <p className="font-medium text-ink">{title}</p>}
        {children && <div className="text-ink-2 [&_li]:ml-4 [&_li]:list-disc [&_ul]:space-y-0.5">{children}</div>}
        {action && <div className="pt-1.5">{action}</div>}
      </div>
    </div>
  );
}

export function ErrorBox({ error, onRetry, children, className }: { error: unknown; onRetry?: () => void; children?: ReactNode; className?: string }) {
  const message = error instanceof Error ? error.message : String(error);
  const problems = error instanceof ApiError ? error.problems : [];
  return (
    <Notice
      tone="critical"
      title={message}
      className={className}
      action={
        onRetry && (
          <Button size="sm" onClick={onRetry}>
            <Icon name="refresh" size={16} />
            Try again
          </Button>
        )
      }
    >
      {problems.length > 0 && (
        <ul>
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {children}
    </Notice>
  );
}
