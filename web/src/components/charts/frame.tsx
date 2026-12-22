"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/ui/icon";
import { DataTable, type Column } from "@/components/ui/table";
import { cx } from "@/lib/cx";
import { fixed } from "@/lib/domain/format";

// Every chart has a title that says what it shows, a legend when it has two or more series, a
// tooltip that gives the value first, and a table view with the same numbers.

export interface LegendItem {
  label: string;
  color: string;
  kind?: "bar" | "line" | "dash" | "band";
}

function Swatch({ color, kind = "bar" }: { color: string; kind?: LegendItem["kind"] }) {
  if (kind === "bar") {
    return (
      <svg width="12" height="12" aria-hidden className="shrink-0">
        <rect width="12" height="12" rx="3" fill={color} />
      </svg>
    );
  }
  if (kind === "band") {
    return (
      <svg width="16" height="12" aria-hidden className="shrink-0">
        <rect width="16" height="12" rx="2" fill={color} />
      </svg>
    );
  }
  return (
    <svg width="20" height="12" aria-hidden className="shrink-0">
      <line x1="2" y1="6" x2="18" y2="6" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={kind === "dash" ? "4 3" : undefined} />
    </svg>
  );
}

export function Legend({ items, className }: { items: LegendItem[]; className?: string }) {
  return (
    <ul className={cx("flex flex-wrap gap-x-4 gap-y-1.5 text-[0.8125rem] text-ink-2", className)}>
      {items.map((item) => (
        <li key={item.label} className="flex items-center gap-1.5">
          <Swatch color={item.color} kind={item.kind} />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

export function ChartFrame({
  title,
  subtitle,
  legend,
  table,
  height = 260,
  children,
  footer,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  legend?: LegendItem[];
  table?: { columns: Column[]; rows: Record<string, unknown>[] };
  height?: number;
  children: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  const [showTable, setShowTable] = useState(false);
  return (
    <figure className={cx("min-w-0 rounded-lg border border-rule bg-surface p-5 sm:p-6", className)}>
      <figcaption className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-[60ch] space-y-1">
          <h3 className="font-sans text-base font-semibold tracking-normal">{title}</h3>
          {subtitle && <p className="text-sm leading-6 text-ink-2">{subtitle}</p>}
        </div>
        {table && (
          <button
            type="button"
            className="no-print inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md px-2.5 text-[0.8125rem] font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink"
            aria-pressed={showTable}
            onClick={() => setShowTable((v) => !v)}
          >
            <Icon name={showTable ? "whatif" : "bill"} size={15} />
            {showTable ? "Show chart" : "Show table"}
          </button>
        )}
      </figcaption>
      {!showTable && legend && legend.length > 1 && <Legend items={legend} className="mt-4" />}
      {showTable && table ? (
        <DataTable className="mt-4" columns={table.columns} rows={table.rows} maxHeight={360} />
      ) : (
        <div className="mt-3" style={{ height }}>
          {children}
        </div>
      )}
      {footer && <div className="mt-3">{footer}</div>}
    </figure>
  );
}

// --- tooltip ---------------------------------------------------------------------------------------

export interface SeriesSpec {
  key: string;
  label: string;
  color: string;
  dashed?: boolean;
}

function TipLine({ color, dashed }: { color: string; dashed?: boolean }) {
  return (
    <svg width="14" height="8" aria-hidden className="shrink-0">
      <line x1="1" y1="4" x2="13" y2="4" stroke={color} strokeWidth="2" strokeLinecap="round" strokeDasharray={dashed ? "3 2" : undefined} />
    </svg>
  );
}

export function makeTip(series: SeriesSpec[], unit: string, digits: number, extra?: (row: Record<string, unknown>) => ReactNode, titleOf?: (label: unknown) => ReactNode) {
  return function Tip(props: { active?: boolean; label?: unknown; payload?: readonly { payload?: Record<string, unknown> }[] }) {
    if (!props.active || !props.payload?.length) return null;
    const row = props.payload[0].payload ?? {};
    return (
      <div className="min-w-[11rem] rounded-md border border-rule bg-surface px-3 py-2.5 text-[0.8125rem] shadow-pop">
        <div className="mb-1.5 font-mono text-[0.75rem] text-ink-3">{titleOf ? titleOf(props.label) : String(props.label ?? "")}</div>
        <div className="space-y-1">
          {series
            .filter((s) => row[s.key] != null)
            .map((s) => (
              <div className="flex items-center gap-2" key={s.key}>
                <TipLine color={s.color} dashed={s.dashed} />
                <strong className="font-semibold tabular-nums text-ink">{unit === "Rs" ? `Rs ${fixed(row[s.key] as number, digits)}` : `${fixed(row[s.key] as number, digits)} ${unit}`}</strong>
                <span className="text-ink-2">{s.label}</span>
              </div>
            ))}
        </div>
        {extra && <div className="mt-1.5 border-t border-rule pt-1.5 text-ink-2">{extra(row)}</div>}
      </div>
    );
  };
}
