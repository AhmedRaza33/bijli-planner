"use client";

import { useEffect, useRef, useState } from "react";
import { useReplaceHome } from "@/components/app/replace-home";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { cx } from "@/lib/cx";
import { api } from "@/lib/api/client";
import { applyToHome } from "@/lib/domain/bill-reading/apply";
import type { BillValues, ImportMode } from "@/lib/domain/bill-reading/checks";
import { checkBillFile } from "@/lib/domain/bill-reading/file";
import { billCheckBody, billedForUnits, matchingAdjustment } from "@/lib/domain/bill-reading/match";
import { readBillText } from "@/lib/domain/bill-reading/read";
import type { BillReading } from "@/lib/domain/bill-reading/types";
import { emptyReading, lastBillFrom, VALUE_KEYS } from "@/lib/domain/bill-reading/values";
import { useApp } from "@/lib/state/app-state";
import { KEYS, save } from "@/lib/state/storage";
import { DropZone } from "./drop-zone";
import type { Progress } from "./read-file";
import { Review } from "./review";

export type ImportStep = "pick" | "reading" | "empty" | "review" | "done";

type State =
  | { step: "pick"; error: string | null }
  | { step: "reading"; fileName: string; progress: Progress }
  | { step: "empty"; fileName: string; method: "text" | "ocr" }
  | { step: "review"; fileName: string | null; method: "text" | "ocr" | "manual"; reading: BillReading }
  | { step: "done"; changes: string[] };

/** The per-unit charges the notified rates leave out, learnt from the bill; null if it can't be worked out. */
async function adjustmentFromBill(values: BillValues): Promise<number | null> {
  const zero = billCheckBody(values, 0);
  const one = billCheckBody(values, 1);
  const target = billedForUnits(values);
  if (!zero || !one || !target) return null;
  try {
    const [a, b] = await Promise.all([api.billCheck(zero), api.billCheck(one)]);
    return matchingAdjustment(a.bill.payable, b.bill.payable, target.billed);
  } catch {
    return null; // the estimate then goes by the notified rates alone
  }
}

const CONFIRM: Record<ImportMode, string> = {
  "new-home": "Looks right, continue",
  "update-home": "Use these values",
  "add-bills": "Add these months",
  "quick-bill": "Fill in the check",
};

const NO_META = { cities: [], locations: [] };

function progressText(p: Progress): string {
  const several = (p.pages ?? 1) > 1;
  switch (p.stage) {
    case "opening":
      return "Opening the file";
    case "reading-text":
      return several ? `Reading page ${p.page} of ${p.pages}` : "Reading the bill";
    case "loading-ocr":
      return "Loading the text reader. The first time takes a few seconds.";
    case "recognising":
      return several ? `Recognising the text on page ${p.page} of ${p.pages}` : "Recognising the text";
    case "reading-boxes":
      return "Online bill found. Reading each box";
  }
}

function progressFraction(p: Progress): number | null {
  if (p.stage === "reading-boxes") return p.fraction ?? 0;
  if (p.stage !== "recognising" || p.fraction == null) return null;
  return ((p.page ?? 1) - 1 + p.fraction) / (p.pages ?? 1);
}

function found(reading: BillReading): number {
  return VALUE_KEYS.filter((k) => reading[k].source === "extracted").length + reading.history.length + reading.charges.length;
}

/**
 * Reading a bill: pick a file, read it on this device, check every field, then confirm. What
 * confirming does depends on where it's used: start a home, update one, add past months, or fill
 * in the quick bill check (through `onApply`, which returns what it filled in).
 */
export function BillImport({
  mode,
  onApply,
  onStepChange,
  className,
}: {
  mode: ImportMode;
  onApply?: (values: BillValues) => string[];
  onStepChange?: (step: ImportStep) => void;
  className?: string;
}) {
  const { household, setupDone, setHousehold, meta } = useApp();
  const replaceHome = useReplaceHome();
  const confirm = useConfirm();
  const [state, setState] = useState<State>({ step: "pick", error: null });
  const reading = useRef<AbortController | null>(null);
  const top = useRef<HTMLDivElement>(null);

  useEffect(() => () => reading.current?.abort(), []);
  // The review is long: after it opens or closes, bring the top of this block back into view.
  const scrollToTop = () =>
    requestAnimationFrame(() => top.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }));
  useEffect(() => {
    onStepChange?.(state.step);
  }, [state.step, onStepChange]);

  const reset = () => {
    reading.current?.abort();
    setState({ step: "pick", error: null });
  };

  const start = async (file: File) => {
    const head = new Uint8Array(await file.slice(0, 1100).arrayBuffer());
    const check = checkBillFile(file, head);
    if (!check.ok) {
      setState({ step: "pick", error: check.error });
      return;
    }
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setState({ step: "reading", fileName: file.name, progress: { stage: "opening" } });
    try {
      const { readBillFile, ReadError } = await import("./read-file");
      try {
        const text = await readBillFile(file, check.kind, (progress) => !controller.signal.aborted && setState((s) => (s.step === "reading" ? { ...s, progress } : s)), controller.signal);
        if (controller.signal.aborted) return;
        const result = readBillText(text.tokens, text.zones);
        setState(found(result) === 0 ? { step: "empty", fileName: file.name, method: text.method } : { step: "review", fileName: file.name, method: text.method, reading: result });
        scrollToTop();
      } catch (error) {
        if (controller.signal.aborted) return;
        setState({ step: "pick", error: error instanceof ReadError ? error.message : "Something went wrong reading this file. Try again, or try another copy of the bill." });
      }
    } catch {
      if (!controller.signal.aborted) setState({ step: "pick", error: "The bill reader couldn't be loaded. Check your connection and try again." });
    }
  };

  const preview = (values: BillValues) => {
    if (mode === "quick-bill") {
      const parts = [values.disco && `Company: ${values.disco}`, values.sanctionedLoad != null && `Sanctioned load: ${values.sanctionedLoad} kW`, values.billMonth && "Bill month", values.units != null && `Units: ${values.units}`];
      return { changes: parts.filter((p): p is string => Boolean(p)), notes: [] };
    }
    const { changes, notes } = applyToHome(mode, values, household, meta ?? NO_META);
    return { changes, notes };
  };

  const onConfirm = async (values: BillValues) => {
    if (mode === "quick-bill") {
      // A quick check can be anyone's bill, so it isn't kept as this home's last bill.
      const filled = onApply?.(values) ?? [];
      setState({ step: "done", changes: filled.length ? [`Filled in: ${filled.join(", ")}.`] : [] });
      scrollToTop();
      return;
    }
    const applied = applyToHome(mode, values, household, meta ?? NO_META);
    const changes = [...applied.changes];
    let next = applied.household;
    if (mode !== "add-bills") {
      const fca = await adjustmentFromBill(values);
      if (fca != null) {
        next = { ...next, fca_rs_per_kwh: fca };
        changes.push(`Fuel and other adjustments: Rs ${fca.toFixed(2)} a unit, so estimates match what this bill charged`);
      }
    }
    if (mode === "new-home") {
      if (household && !setupDone) {
        const ok = await confirm({
          title: `Replace “${household.name}”?`,
          body: "You started setting up a home by hand. Starting from this bill replaces it, including any appliances you added.",
          confirm: "Replace it",
          danger: true,
        });
        if (!ok) return;
      }
      if (await replaceHome(next, { finished: false, to: "/setup/solar" })) save(KEYS.lastBill, lastBillFrom(values));
      return;
    }
    setHousehold(next);
    save(KEYS.lastBill, lastBillFrom(values));
    setState({ step: "done", changes });
    scrollToTop();
  };

  return (
    <div ref={top} className={cx("@container/import scroll-mt-24", className)}>
      {state.step === "pick" && (
        <div className="space-y-4">
          {state.error && (
            <Notice tone="critical" title="This file can't be read">
              {state.error}
            </Notice>
          )}
          <DropZone onFile={start} compact={mode !== "new-home"} />
        </div>
      )}

      {state.step === "reading" && <Reading fileName={state.fileName} progress={state.progress} onCancel={reset} />}

      {state.step === "empty" && (
        <div className="space-y-4">
          <Notice tone="warning" title="Nothing could be read from this file">
            {state.method === "ocr"
              ? "Try a sharper photo, taken straight on in good light with the whole bill in the frame, or the PDF from your company's website."
              : "This PDF has text, but none of it looks like a bill's fields."}{" "}
            Or fill in the values yourself.
          </Notice>
          <div className="flex flex-wrap gap-3">
            <Button onClick={reset}>
              <Icon name="upload" size={16} />
              Try another file
            </Button>
            <Button variant="ghost" onClick={() => setState({ step: "review", fileName: state.fileName, method: "manual", reading: emptyReading() })}>
              Fill them in here
            </Button>
          </div>
        </div>
      )}

      {state.step === "review" && (
        <Review
          key={state.fileName ?? "manual"}
          mode={mode}
          reading={state.reading}
          method={state.method}
          fileName={state.fileName}
          meta={meta}
          preview={preview}
          confirmLabel={CONFIRM[mode]}
          onConfirm={onConfirm}
          onRestart={reset}
          simple={mode === "new-home" || mode === "quick-bill"}
        />
      )}

      {state.step === "done" && (
        <Notice
          tone="good"
          title={mode === "quick-bill" ? "Filled in from your bill" : "Saved from your bill"}
          action={
            <Button variant="ghost" size="sm" onClick={reset}>
              Read another bill
            </Button>
          }
        >
          {state.changes.length > 0 && (
            <ul className="mt-1 space-y-0.5">
              {state.changes.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
        </Notice>
      )}
    </div>
  );
}

function Reading({ fileName, progress, onCancel }: { fileName: string; progress: Progress; onCancel: () => void }) {
  const fraction = progressFraction(progress);
  const text = progressText(progress);
  return (
    <div className="space-y-4 rounded-lg border border-rule bg-surface-2 px-5 py-6" aria-live="polite">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 font-medium">
            <Icon name="file" size={16} className="shrink-0 text-ink-3" />
            <span className="truncate">{fileName}</span>
          </p>
          <p className="text-sm text-ink-2">
            {text}
            {fraction != null && <span className="tabular-nums">, {Math.round(fraction * 100)}%</span>}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <div
        role="progressbar"
        aria-label="Reading the bill"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={fraction != null ? Math.round(fraction * 100) : undefined}
        className="relative h-1.5 overflow-hidden rounded-full bg-sunken"
      >
        {fraction != null ? (
          <div className="h-full rounded-full bg-ink transition-[width] duration-300 ease-out" style={{ width: `${Math.max(4, fraction * 100)}%` }} />
        ) : (
          <div className="absolute inset-y-0 w-1/3 animate-[slide_1.4s_ease-in-out_infinite] rounded-full bg-ink-3" />
        )}
      </div>
    </div>
  );
}
