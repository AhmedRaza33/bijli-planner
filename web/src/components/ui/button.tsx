import Link from "next/link";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from "react";
import { cx } from "@/lib/cx";
import { Spinner } from "./feedback";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "quiet" | "inverse" | "inverse-outline";
export type ButtonSize = "sm" | "md" | "lg";

const BASE =
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium transition-[background-color,border-color,color,box-shadow,transform] duration-150 ease-out active:translate-y-px disabled:pointer-events-none disabled:opacity-45";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-btn text-btn-ink hover:bg-btn-hover",
  secondary: "border border-rule-strong bg-surface text-ink hover:border-ink-3 hover:bg-surface-2",
  ghost: "text-ink-2 hover:bg-sunken hover:text-ink",
  danger: "border border-rule-strong bg-surface text-bad hover:border-bad hover:bg-bad-soft",
  quiet: "text-accent underline-offset-4 hover:underline px-0! h-auto!",
  // On an ink band (the inverse of the page).
  inverse: "bg-btn-ink text-btn hover:bg-btn-ink/88",
  "inverse-outline": "text-btn-ink ring-1 ring-inset ring-btn-ink/35 hover:bg-btn-ink/10",
};

const SIZES: Record<ButtonSize, string> = {
  sm: "h-9 px-3 text-sm",
  md: "h-11 px-4 text-[0.9375rem]",
  lg: "h-12 px-6 text-base",
};

export function buttonClass({ variant = "secondary", size = "md", full = false, className }: { variant?: ButtonVariant; size?: ButtonSize; full?: boolean; className?: string } = {}) {
  return cx(BASE, VARIANTS[variant], SIZES[size], full && "w-full", className);
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize; full?: boolean; busy?: boolean; busyText?: string };

export function Button({ variant, size, full, busy = false, busyText, className, children, disabled, type = "button", ...props }: ButtonProps) {
  return (
    <button type={type} className={buttonClass({ variant, size, full, className })} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy && <Spinner size={16} />}
      {busy && busyText ? busyText : children}
    </button>
  );
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string; variant?: ButtonVariant; size?: ButtonSize; full?: boolean; children: ReactNode };

export function ButtonLink({ href, variant, size, full, className, children, ...props }: LinkProps) {
  return (
    <Link href={href} className={buttonClass({ variant, size, full, className })} {...props}>
      {children}
    </Link>
  );
}

/** A link in running text, or one leaving the site (opens in a new tab). */
export function TextLink({ href, children, external = false, className }: { href: string; children: ReactNode; external?: boolean; className?: string }) {
  if (external || /^https?:/.test(href)) {
    return (
      <a href={href} target="_blank" rel="noreferrer" className={cx("link", className)}>
        {children}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  return (
    <Link href={href} className={cx("link", className)}>
      {children}
    </Link>
  );
}
