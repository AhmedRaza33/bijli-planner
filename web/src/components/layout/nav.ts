import type { IconName } from "@/components/ui/icon";

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
}

/** The four screens of a planned home, in the header on wide screens and the tab bar on phones. */
export const APP_TABS: NavItem[] = [
  { href: "/plan", label: "Savings", icon: "plan" },
  { href: "/bill", label: "Bill", icon: "bill" },
  { href: "/what-if", label: "What-if", icon: "whatif" },
  { href: "/settings", label: "Settings", icon: "settings" },
];

export const SECONDARY: { href: string; label: string }[] = [
  { href: "/quick-bill", label: "Quick bill check" },
  { href: "/algorithms", label: "Algorithms" },
];

export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Screens where the phone tab bar would get in the way (setting up, signing in). */
export function hidesTabBar(pathname: string): boolean {
  return pathname.startsWith("/setup") || pathname === "/start" || pathname === "/admin";
}
