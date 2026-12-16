"use client";

import { ScreenError } from "@/components/layout/screen-error";

export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return <ScreenError error={error} retry={retry} padded />;
}
