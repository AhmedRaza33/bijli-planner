"use client";

import { useEffect } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { cx } from "@/lib/cx";

/** What a screen shows when it fails while drawing: the header and footer stay, with a way back. */
export function ScreenError({ error, retry, padded = false }: { error: Error & { digest?: string }; retry: () => void; padded?: boolean }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div role="alert" className={cx("space-y-5 py-16 [&>*]:max-w-xl", padded && "mx-auto w-full max-w-[76rem] px-5 sm:px-8")}>
      <p className="eyebrow">Something went wrong</p>
      <h1 className="text-[2.125rem] leading-[1.1] sm:text-[2.5rem]">This page couldn&apos;t be shown.</h1>
      <p className="text-[1.0625rem] leading-7 text-ink-2">
        Your home and settings are still saved in this browser. Try again, and if it keeps happening, open the home page and come back.
      </p>
      {error.digest && <p className="font-mono text-[0.8125rem] text-ink-3">Reference: {error.digest}</p>}
      <div className="flex flex-wrap gap-3">
        <Button variant="primary" onClick={() => retry()}>
          Try again
        </Button>
        <ButtonLink href="/">Home page</ButtonLink>
      </div>
    </div>
  );
}
