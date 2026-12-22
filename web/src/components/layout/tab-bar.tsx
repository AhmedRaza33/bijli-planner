"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/ui/icon";
import { cx } from "@/lib/cx";
import { useApp } from "@/lib/state/app-state";
import { APP_TABS, hidesTabBar, isActive } from "./nav";

/** Phone navigation for a planned home: the four screens within thumb reach. */
export function TabBar() {
  const pathname = usePathname();
  const { ready, household, setupDone } = useApp();
  if (!ready || !household || !setupDone || hidesTabBar(pathname)) return null;
  return (
    <nav aria-label="Main" className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-rule bg-bg/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md lg:hidden">
      <ul className="mx-auto grid max-w-lg grid-cols-4">
        {APP_TABS.map((t) => {
          const active = isActive(pathname, t.href);
          return (
            <li key={t.href}>
              <Link
                href={t.href}
                aria-current={active ? "page" : undefined}
                className={cx("flex h-16 flex-col items-center justify-center gap-1 text-[0.6875rem] font-medium transition-colors", active ? "text-ink" : "text-ink-3 hover:text-ink-2")}
              >
                <Icon name={t.icon} size={22} strokeWidth={active ? 2 : 1.75} />
                {t.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Room at the bottom of a page so the tab bar never covers the last line. */
export function TabBarSpacer() {
  const pathname = usePathname();
  const { ready, household, setupDone } = useApp();
  if (!ready || !household || !setupDone || hidesTabBar(pathname)) return null;
  return <div aria-hidden className="h-16 lg:hidden" />;
}
