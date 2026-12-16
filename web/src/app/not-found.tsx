import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter } from "@/components/layout/site-footer";
import { SiteHeader } from "@/components/layout/site-header";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

export const metadata: Metadata = { title: "Page not found" };

const PLACES = [
  { href: "/plan", label: "Today's plan", hint: "What to run when, for the smallest bill" },
  { href: "/bill", label: "Your bill", hint: "Every charge, with and without the plan" },
  { href: "/quick-bill", label: "Quick bill check", hint: "Any bill, worked out line by line" },
  { href: "/settings#sources", label: "Sources and assumptions", hint: "The tariffs behind every number" },
];

export default function NotFound() {
  return (
    <>
      <SiteHeader />
      <main id="main" className="mx-auto w-full max-w-[76rem] px-5 py-16 sm:px-8 sm:py-24">
        <div className="grid gap-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-16">
          <div className="max-w-xl space-y-5">
            <p className="eyebrow">Error 404</p>
            <h1 className="text-[2.5rem] leading-[1.06] sm:text-[3.25rem]">There&apos;s no page at this address.</h1>
            <p className="text-[1.0625rem] leading-7 text-ink-2">It may be mistyped, or the page has moved. Your home and plans are still saved in this browser.</p>
            <ButtonLink href="/" variant="primary">
              Go to the home page
              <Icon name="arrowRight" size={18} />
            </ButtonLink>
          </div>
          <ul className="divide-y divide-rule self-start border-y border-rule">
            {PLACES.map((p) => (
              <li key={p.href}>
                <Link href={p.href} className="group flex items-center justify-between gap-4 py-4 transition-colors hover:bg-surface-2 sm:px-2">
                  <span>
                    <span className="block font-medium group-hover:text-accent">{p.label}</span>
                    <span className="block text-sm text-ink-3">{p.hint}</span>
                  </span>
                  <Icon name="chevronRight" size={18} className="shrink-0 text-ink-3 transition-transform group-hover:translate-x-0.5" />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
