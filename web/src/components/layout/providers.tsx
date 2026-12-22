"use client";

import { LazyMotion, MotionConfig, domAnimation } from "motion/react";
import type { ReactNode } from "react";
import { ConfirmProvider } from "@/components/ui/confirm";
import { AppProvider } from "@/lib/state/app-state";

export function Providers({ children }: { children: ReactNode }) {
  return (
    <AppProvider>
      {/* Animations load only the DOM features they use and stop for people who ask for less motion. */}
      <LazyMotion features={domAnimation} strict>
        <MotionConfig reducedMotion="user">
          <ConfirmProvider>{children}</ConfirmProvider>
        </MotionConfig>
      </LazyMotion>
    </AppProvider>
  );
}
