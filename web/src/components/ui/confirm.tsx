"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "./button";

interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  confirm: string;
  cancel?: string;
  danger?: boolean;
}

const ConfirmContext = createContext<((options: ConfirmOptions) => Promise<boolean>) | null>(null);

/**
 * Asks before anything that can't be undone, in a real dialog rather than window.confirm (which
 * some browsers and embedded views block).
 */
export function ConfirmProvider({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const resolver = useRef<((answer: boolean) => void) | null>(null);
  const [options, setOptions] = useState<ConfirmOptions | null>(null);

  const confirm = useCallback(
    (next: ConfirmOptions) =>
      new Promise<boolean>((resolve) => {
        resolver.current?.(false);
        resolver.current = resolve;
        setOptions(next);
      }),
    [],
  );

  useEffect(() => {
    if (options && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [options]);

  const answer = useCallback((value: boolean) => {
    resolver.current?.(value);
    resolver.current = null;
    if (dialog.current?.open) dialog.current.close();
    setOptions(null);
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <dialog
        ref={dialog}
        aria-labelledby="confirm-title"
        onClose={() => resolver.current && answer(false)}
        className="m-auto w-[min(28rem,calc(100vw-2rem))] rounded-lg border border-rule bg-surface p-0 text-ink shadow-pop open:animate-enter"
      >
        {options && (
          <form
            method="dialog"
            className="space-y-5 p-6"
            onSubmit={(e) => {
              e.preventDefault();
              answer(true);
            }}
          >
            <div className="space-y-2">
              <h2 id="confirm-title" className="text-xl leading-7">
                {options.title}
              </h2>
              {options.body && <div className="text-[0.9375rem] leading-6 text-ink-2">{options.body}</div>}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={() => answer(false)} autoFocus>
                {options.cancel ?? "Cancel"}
              </Button>
              <Button type="submit" variant={options.danger ? "danger" : "primary"}>
                {options.confirm}
              </Button>
            </div>
          </form>
        )}
      </dialog>
    </ConfirmContext.Provider>
  );
}

export function useConfirm() {
  const confirm = useContext(ConfirmContext);
  if (!confirm) throw new Error("useConfirm outside ConfirmProvider");
  return confirm;
}
