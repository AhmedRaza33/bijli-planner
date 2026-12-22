"use client";

import Link from "next/link";
import { Segmented } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { useApp, type ThemeChoice } from "@/lib/state/app-state";
import sample from "@/content/homepage-sample.json";
import { LogoMark } from "./logo";
import { TabBarSpacer } from "./tab-bar";

const COLUMNS: { title: string; links: { href: string; label: string }[] }[] = [
  {
    title: "Plan",
    links: [
      { href: "/plan", label: "Your savings" },
      { href: "/bill", label: "Your bill" },
      { href: "/what-if", label: "What if…" },
      { href: "/quick-bill", label: "Quick bill check" },
    ],
  },
  {
    title: "Understand",
    links: [
      { href: "/algorithms", label: "Algorithms" },
      { href: "/settings#sources", label: "Sources and assumptions" },
      { href: "/admin", label: "Tariff admin" },
    ],
  },
];

export function ThemeSwitcher() {
  const { theme, setTheme, ready } = useApp();
  return (
    <Segmented<ThemeChoice>
      label="Theme"
      size="sm"
      value={ready ? theme : "system"}
      onChange={setTheme}
      options={[
        { value: "system", label: <span className="flex items-center gap-1.5"><Icon name="monitor" size={14} />Auto</span> },
        { value: "light", label: <span className="flex items-center gap-1.5"><Icon name="sun" size={14} />Light</span> },
        { value: "dark", label: <span className="flex items-center gap-1.5"><Icon name="moon" size={14} />Dark</span> },
      ]}
    />
  );
}

export function SiteFooter() {
  const { meta } = useApp();
  // The tariff in force, from the planner; before it answers, the one the homepage sample used.
  const live = meta?.tariffs.find((t) => t.status === "verified");
  const tariff = live ? { source_ref: live.source_ref, effective_from: live.effective_from, source_url: live.source_url } : sample.tariff;
  return (
    <footer className="no-print mt-24 border-t border-rule">
      <div className="mx-auto grid max-w-[76rem] gap-10 px-5 py-12 sm:px-8 md:grid-cols-[1.4fr_1fr_1fr_1.2fr]">
        <div className="max-w-xs space-y-3">
          <div className="flex items-center gap-2.5">
            <LogoMark />
            <span className="font-display text-lg font-medium">Bijli planner</span>
          </div>
          <p className="text-sm leading-6 text-ink-2">Plans for Pakistani homes: when to run what, so the bill is as low as it can be and every rule you set is kept.</p>
        </div>
        {COLUMNS.map((c) => (
          <div key={c.title} className="space-y-3">
            <p className="eyebrow">{c.title}</p>
            <ul className="space-y-2 text-sm">
              {c.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="text-ink-2 transition-colors hover:text-ink">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className="space-y-3">
          <p className="eyebrow">Rates in use</p>
          <p className="text-sm leading-6 text-ink-2">
            NEPRA uniform tariff,{" "}
            <a href={tariff.source_url} target="_blank" rel="noreferrer" className="link">
              {tariff.source_ref}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            , in effect from {tariff.effective_from}.
          </p>
          <p className="text-sm leading-6 text-ink-3">Every figure is an estimate unless it comes from your meter.</p>
        </div>
      </div>
      <div className="border-t border-rule">
        <div className="mx-auto flex max-w-[76rem] flex-col gap-4 px-5 py-5 text-[0.8125rem] text-ink-3 sm:flex-row sm:items-center sm:justify-between sm:px-8">
          <p>Bijli planner · a Design and Analysis of Algorithms course project</p>
          <ThemeSwitcher />
        </div>
      </div>
      <TabBarSpacer />
    </footer>
  );
}
