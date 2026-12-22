import Link from "next/link";
import { cx } from "@/lib/cx";

/** The mark is a day in four bars, the tallest at midday in sun amber: what the planner moves things into. */
export function LogoMark({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 22 22" aria-hidden className={className}>
      <rect x="1.5" y="11" width="3.4" height="9" rx="1.1" fill="currentColor" />
      <rect x="6.6" y="7.5" width="3.4" height="12.5" rx="1.1" fill="currentColor" />
      <rect x="11.7" y="2" width="3.4" height="18" rx="1.1" fill="var(--sun)" />
      <rect x="16.8" y="9.5" width="3.4" height="10.5" rx="1.1" fill="currentColor" />
    </svg>
  );
}

export function Logo({ href = "/", className }: { href?: string; className?: string }) {
  return (
    <Link href={href} className={cx("group inline-flex items-center gap-2.5 rounded-md text-ink", className)} aria-label="Bijli planner, home">
      <LogoMark className="transition-transform duration-300 ease-out group-hover:-translate-y-px" />
      <span className="flex items-baseline gap-1.5 leading-none">
        <span className="font-display text-[1.375rem] font-medium tracking-[-0.02em]">Bijli</span>
        <span className="text-[0.9375rem] text-ink-2">planner</span>
      </span>
    </Link>
  );
}
