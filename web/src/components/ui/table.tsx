import type { ReactNode } from "react";
import { num } from "@/lib/domain/format";
import { cx } from "@/lib/cx";

export interface Column<Row = Record<string, unknown>> {
  key: string;
  label: string;
  num?: boolean;
  format?: (value: unknown, row: Row) => ReactNode;
  className?: string;
}

/** A table with quiet headings and right-aligned figures; scrolls inside its own box when long. */
export function DataTable<Row extends object = Record<string, unknown>>({
  columns,
  rows,
  maxHeight,
  caption,
  className,
  rowKey,
  isTotal,
}: {
  columns: Column<Row>[];
  rows: Row[];
  maxHeight?: number;
  caption?: string;
  className?: string;
  rowKey?: (row: Row, index: number) => string | number;
  isTotal?: (row: Row) => boolean;
}) {
  return (
    <div className={cx("overflow-auto", className)} style={maxHeight ? { maxHeight } : undefined} tabIndex={maxHeight ? 0 : undefined}>
      <table className="data-table">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.key} scope="col" className={cx(c.num && "num", c.className)}>
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const record = row as Record<string, unknown>;
            const total = isTotal ? isTotal(row) : Boolean(record._total ?? record.total);
            return (
              <tr key={rowKey ? rowKey(row, i) : i} className={total ? "total" : undefined}>
                {columns.map((c) => {
                  const value = record[c.key];
                  return (
                    <td key={c.key} className={cx(c.num && "num", c.className)}>
                      {c.format ? c.format(value, row) : typeof value === "number" ? num(value, 3) : value == null ? "–" : String(value)}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
