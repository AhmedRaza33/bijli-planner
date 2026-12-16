"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ButtonLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cx } from "@/lib/cx";
import { useApp } from "@/lib/state/app-state";
import { Logo } from "./logo";
import { APP_TABS, SECONDARY, isActive } from "./nav";

function NavLink({ href, label, pathname }: { href: string; label: string; pathname: string }) {
  const active = isActive(pathname, href);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cx(
        "relative flex h-16 items-center px-3 text-[0.9375rem] transition-colors",
        active ? "text-ink after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-ink" : "text-ink-2 hover:text-ink",
      )}
    >
      {label}
    </Link>
  );
}

/** One header for the whole site; the call to action changes once a home is set up. */
export function SiteHeader() {
  const pathname = usePathname();
  const { ready, household, setupDone } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);
  const menuButton = useRef<HTMLButtonElement>(null);
  const planned = ready && Boolean(household) && setupDone;

  // Close the phone menu when the page changes.
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setMenuOpen(false);
  }

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const onHome = pathname === "/";
  const links = [...APP_TABS.slice(0, 3), ...SECONDARY];

  return (
    <header className="no-print sticky top-0 z-40 border-b border-rule bg-bg/90 backdrop-blur-md supports-[backdrop-filter]:bg-bg/75">
      <a href="#main" className="sr-only rounded-md bg-btn px-3 py-2 text-btn-ink focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50">
        Skip to the content
      </a>
      <div className="mx-auto flex h-16 max-w-[76rem] items-center gap-4 px-5 sm:px-8">
        <Logo />
        <nav aria-label="Main" className="ml-6 hidden items-center lg:flex">
          {links.map((l) => (
            <NavLink key={l.href} href={l.href} label={l.label} pathname={pathname} />
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2">
          {planned && household && !onHome && (
            <Link
              href="/settings"
              title="This home's settings"
              className="hidden max-w-[16rem] items-center gap-2 truncate rounded-md px-2.5 py-1.5 text-sm text-ink-2 transition-colors hover:bg-sunken hover:text-ink md:flex"
            >
              <Icon name="home" size={16} />
              <span className="truncate">{household.name}</span>
            </Link>
          )}
          <Link
            href="/settings"
            aria-current={isActive(pathname, "/settings") ? "page" : undefined}
            className={cx("hidden h-9 items-center gap-1.5 rounded-md px-2.5 text-sm transition-colors hover:bg-sunken lg:flex", isActive(pathname, "/settings") ? "text-ink" : "text-ink-2")}
          >
            <Icon name="settings" size={17} />
            Settings
          </Link>
          {planned ? (
            onHome && (
              <ButtonLink href="/plan" variant="primary" size="sm">
                Open my plan
              </ButtonLink>
            )
          ) : (
            !pathname.startsWith("/setup") &&
            pathname !== "/start" && (
              <ButtonLink href="/start" variant="primary" size="sm">
                Get started
              </ButtonLink>
            )
          )}
          <button
            ref={menuButton}
            type="button"
            className="flex h-9 w-9 items-center justify-center rounded-md text-ink-2 hover:bg-sunken hover:text-ink lg:hidden"
            aria-expanded={menuOpen}
            aria-controls="site-menu"
            aria-label={menuOpen ? "Close the menu" : "Open the menu"}
            onClick={() => setMenuOpen((open) => !open)}
          >
            <Icon name={menuOpen ? "x" : "menu"} size={20} />
          </button>
        </div>
      </div>
      {menuOpen && (
        <nav id="site-menu" aria-label="Menu" className="animate-fade border-t border-rule bg-bg px-5 pb-6 pt-2 sm:px-8 lg:hidden">
          <ul className="divide-y divide-rule">
            {[...APP_TABS, ...SECONDARY, { href: "/start", label: planned ? "Start a new home" : "Get started" }].map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  aria-current={isActive(pathname, l.href) ? "page" : undefined}
                  className={cx("flex items-center justify-between py-3.5 text-base", isActive(pathname, l.href) ? "font-medium text-ink" : "text-ink-2")}
                >
                  {l.label}
                  <Icon name="chevronRight" size={16} className="text-ink-3" />
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </header>
  );
}
