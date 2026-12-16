"use client";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { useApp } from "@/lib/state/app-state";

/** Tells people when the planner behind the site can't be reached, with a way to try again. */
export function AppNotices() {
  const { metaError, retryMeta } = useApp();
  if (!metaError) return null;
  return (
    <Notice
      tone="critical"
      title="Can't reach the planner"
      className="mb-8"
      action={
        <Button size="sm" onClick={retryMeta}>
          Try again
        </Button>
      }
    >
      <p>{metaError}</p>
      {process.env.NODE_ENV === "development" && (
        <p className="mt-1">
          Start it with <code className="font-mono text-[0.8125rem]">python -m uvicorn api.main:app --port 8000</code>.
        </p>
      )}
    </Notice>
  );
}
