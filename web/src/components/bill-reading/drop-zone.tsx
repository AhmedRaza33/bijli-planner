"use client";

import { useState, type DragEvent } from "react";
import { Icon } from "@/components/ui/icon";
import { cx } from "@/lib/cx";
import { ACCEPT } from "@/lib/domain/bill-reading/file";

/** Where a bill goes in: a file picker that also takes a dropped file, and the camera on phones. */
export function DropZone({ onFile, compact = false }: { onFile: (file: File) => void; compact?: boolean }) {
  const [over, setOver] = useState(false);

  const take = (files: FileList | null) => {
    const file = files?.[0];
    if (file) onFile(file);
  };
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    take(e.dataTransfer.files);
  };

  return (
    <div className="space-y-3">
      <label
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={drop}
        className={cx(
          "group relative flex cursor-pointer items-center gap-4 rounded-lg border border-dashed px-5 transition-colors duration-150",
          "has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-surface",
          compact ? "py-4" : "py-7 sm:py-9",
          over ? "border-accent bg-accent-soft" : "border-rule-strong bg-surface-2 hover:border-ink-3 hover:bg-sunken/60",
        )}
      >
        <input
          type="file"
          accept={ACCEPT}
          className="sr-only"
          onChange={(e) => {
            take(e.target.files);
            e.target.value = "";
          }}
        />
        <span className={cx("flex shrink-0 items-center justify-center rounded-md border border-rule bg-surface text-ink-2 transition-transform duration-200 group-hover:-translate-y-0.5", compact ? "h-10 w-10" : "h-12 w-12")}>
          <Icon name="upload" size={compact ? 18 : 20} />
        </span>
        <span className="min-w-0 space-y-0.5">
          <span className="block font-medium text-ink">
            {over ? "Drop it here" : "Choose your bill"}
            <span className="hidden font-normal text-ink-2 sm:inline"> {over ? "" : "or drop it here"}</span>
          </span>
          <span className="block text-sm text-ink-3">PDF, JPG or PNG, up to 15 MB</span>
        </span>
      </label>

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="flex items-center gap-1.5 text-[0.8125rem] leading-5 text-ink-3">
          <Icon name="lock" size={14} />
          Read in your browser. The file isn&apos;t uploaded.
        </p>
        <label className="hidden cursor-pointer items-center gap-1.5 text-sm font-medium text-accent pointer-coarse:inline-flex has-[:focus-visible]:underline">
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="sr-only"
            onChange={(e) => {
              take(e.target.files);
              e.target.value = "";
            }}
          />
          <Icon name="file" size={16} />
          Take a photo of the bill
        </label>
      </div>
    </div>
  );
}
