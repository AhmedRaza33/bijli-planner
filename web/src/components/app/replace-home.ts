"use client";

import { useRouter } from "next/navigation";
import { useConfirm } from "@/components/ui/confirm";
import type { Household } from "@/lib/api/types";
import { useApp } from "@/lib/state/app-state";

/**
 * Put a different home in this browser (a new one, a sample, one read from a bill), asking first
 * when that would replace a home that was already set up.
 */
export function useReplaceHome() {
  const { household, setupDone, replaceHousehold } = useApp();
  const confirm = useConfirm();
  const router = useRouter();
  return async (next: Household, { finished, to }: { finished: boolean; to?: string }): Promise<boolean> => {
    if (household && setupDone) {
      const ok = await confirm({
        title: `Replace “${household.name}”?`,
        body: "Only one home is kept in this browser. To keep this one, save it from Settings first (save to your homes, or download it as a file).",
        confirm: "Replace it",
        danger: true,
      });
      if (!ok) return false;
    }
    replaceHousehold(next, finished);
    if (to) router.push(to);
    return true;
  };
}
