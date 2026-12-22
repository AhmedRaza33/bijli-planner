"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { ButtonLink } from "@/components/ui/button";
import { PageSkeleton } from "@/components/ui/feedback";
import { Icon } from "@/components/ui/icon";
import type { Household } from "@/lib/api/types";
import { useApp } from "@/lib/state/app-state";

/** Change part of the home in this browser. */
export function useSetHome(): (change: Partial<Household>) => void {
  const { updateHousehold } = useApp();
  return (change) => updateHousehold((home) => ({ ...home, ...change }));
}

/** Setup steps need a home to edit: without one, go back to the start. */
export function RequireHome({ children }: { children: (home: Household) => ReactNode }) {
  const { ready, household } = useApp();
  const router = useRouter();
  useEffect(() => {
    if (ready && !household) router.replace("/start");
  }, [ready, household, router]);
  if (!ready || !household) return <PageSkeleton />;
  return <>{children(household)}</>;
}

/** What the Plan, Bill and What-if screens show when this browser has no home yet. */
export function NeedHome({ what }: { what: string }) {
  return (
    <div className="grid gap-10 border-y border-rule py-12 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
      <div className="max-w-xl space-y-3">
        <p className="eyebrow">No home in this browser yet</p>
        <h1 className="text-[2.125rem] leading-[1.1] sm:text-[2.5rem]">Set up your home to see {what}.</h1>
        <p className="text-[1.0625rem] leading-7 text-ink-2">
          It needs your connection and the appliances you run. Start from last month&apos;s bill, or look around with one of the sample homes first.
        </p>
      </div>
      <div className="flex flex-wrap gap-3">
        <ButtonLink href="/start" variant="primary" size="lg">
          Get started
          <Icon name="arrowRight" size={18} />
        </ButtonLink>
        <ButtonLink href="/start#samples" size="lg">
          Try a sample home
        </ButtonLink>
      </div>
    </div>
  );
}

/** Shows children only once this browser's home has been read, so nothing flashes or redirects wrongly. */
export function WhenReady({ children }: { children: ReactNode }) {
  const { ready } = useApp();
  return ready ? <>{children}</> : <PageSkeleton />;
}
