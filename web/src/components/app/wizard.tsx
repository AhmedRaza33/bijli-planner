"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cx } from "@/lib/cx";

export const WIZARD_STEPS = [
  { href: "/start", label: "Start" },
  { href: "/setup/connection", label: "Connection" },
  { href: "/setup/solar", label: "Solar and backup" },
  { href: "/setup/appliances", label: "Appliances" },
  { href: "/setup/bills", label: "Past bills" },
];

export function WizardProgress({ step }: { step: number }) {
  return (
    <nav aria-label="Setting up your home" className="space-y-3">
      <p className="eyebrow">
        Step {step} of {WIZARD_STEPS.length}
      </p>
      <ol className="grid grid-cols-5 gap-1.5">
        {WIZARD_STEPS.map((s, i) => {
          const n = i + 1;
          const state = n < step ? "done" : n === step ? "current" : "todo";
          const bar = <span className={cx("block h-1 rounded-full transition-colors duration-300", state === "todo" ? "bg-rule" : state === "current" ? "bg-ink" : "bg-ink-3")} />;
          const label = (
            <span className={cx("mt-2 hidden truncate text-[0.8125rem] md:block", state === "current" ? "font-medium text-ink" : "text-ink-3", state === "done" && "group-hover:text-ink")}>
              {s.label}
            </span>
          );
          return (
            <li key={s.href} aria-current={state === "current" ? "step" : undefined}>
              {state === "done" ? (
                <Link href={s.href} className="group block rounded-sm" aria-label={`Back to step ${n}: ${s.label}`}>
                  {bar}
                  {label}
                </Link>
              ) : (
                <span className="block" aria-label={state === "current" ? `Step ${n}: ${s.label}` : `Step ${n}: ${s.label}, not yet`}>
                  {bar}
                  {label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

/** A setup step: progress, title, the step's sections, and Back / Next kept in reach at the bottom. */
export function WizardFrame({
  step,
  title,
  intro,
  back,
  nextLabel = "Next",
  onNext,
  busy = false,
  busyText = "Checking…",
  aside,
  children,
}: {
  step: number;
  title: string;
  intro?: ReactNode;
  back: string;
  nextLabel?: string;
  onNext: () => void;
  busy?: boolean;
  busyText?: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="space-y-10">
      <WizardProgress step={step} />
      <header className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl space-y-3">
          <h1 className="text-[2.125rem] leading-[1.08] sm:text-[2.625rem]">{title}</h1>
          {intro && <div className="text-[1.0625rem] leading-7 text-ink-2">{intro}</div>}
        </div>
        {aside}
      </header>
      <div className="space-y-10">{children}</div>
      <div className="sticky bottom-0 z-30 -mx-5 border-t border-rule bg-bg/92 px-5 py-3 backdrop-blur-md sm:-mx-8 sm:px-8">
        <div className="flex items-center justify-between gap-3">
          <ButtonLink href={back} variant="ghost">
            <Icon name="arrowLeft" size={18} />
            Back
          </ButtonLink>
          <Button variant="primary" onClick={onNext} busy={busy} busyText={busyText}>
            {nextLabel}
            <Icon name="arrowRight" size={18} />
          </Button>
        </div>
      </div>
    </div>
  );
}
