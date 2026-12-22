"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useReplaceHome } from "@/components/app/replace-home";
import { WizardProgress } from "@/components/app/wizard";
import { BillImport, type ImportStep } from "@/components/bill-reading/bill-import";
import { Button, ButtonLink, TextLink } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/feedback";
import { Icon } from "@/components/ui/icon";
import { Badge, Footnote } from "@/components/ui/page";
import { api } from "@/lib/api/client";
import type { Household } from "@/lib/api/types";
import { num } from "@/lib/domain/format";
import { newHousehold } from "@/lib/domain/household";
import { useApp } from "@/lib/state/app-state";

const SETUP_LABEL: Record<string, string> = { ups: "UPS", hybrid: "Hybrid inverter" };

function SampleHomes() {
  const replaceHome = useReplaceHome();
  const [samples, setSamples] = useState<Household[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    api.samples().then(
      (homes) => live && setSamples(homes),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, []);

  return (
    <section id="samples" className="scroll-mt-24 border-t border-rule pt-8">
      <div className="grid gap-6 lg:grid-cols-[15rem_minmax(0,1fr)] lg:gap-10">
        <div className="space-y-2">
          <h2 className="text-[1.375rem] leading-7">Or see an example first</h2>
          <p className="text-sm leading-6 text-ink-2">Five example homes, from a small protected connection to a hybrid inverter with a lithium battery. Open one to see its plan.</p>
        </div>
        <div className="min-w-0">
          {failed && <p className="py-4 text-sm text-ink-2">The sample homes couldn&apos;t be loaded. Check that the planner is running, then reload the page.</p>}
          {!samples && !failed && (
            <div className="space-y-3">
              {[0, 1, 2].map((i) => (
                <Skeleton key={i} className="h-14" />
              ))}
            </div>
          )}
          {samples && (
            <ul className="divide-y divide-rule border-y border-rule">
              {samples.map((home) => (
                <li key={home.name}>
                  <button
                    type="button"
                    onClick={() => replaceHome(home, { finished: true, to: "/plan" })}
                    className="group grid w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-4 py-4 text-left transition-colors hover:bg-surface-2 sm:px-2"
                  >
                    <span className="min-w-0 space-y-1">
                      <span className="block font-medium group-hover:text-accent">{home.name}</span>
                      <span className="flex flex-wrap gap-1.5">
                        <Badge>{home.utility}</Badge>
                        <Badge>{num(home.sanctioned_load_kw)} kW</Badge>
                        {home.pv_kwp > 0 && <Badge tone="sun">{num(home.pv_kwp)} kW solar</Badge>}
                        {home.storage && <Badge tone="accent">{SETUP_LABEL[home.storage.setup] ?? home.storage.setup}</Badge>}
                        <Badge>{home.appliances.length} appliances</Badge>
                      </span>
                    </span>
                    <span className="flex items-center gap-1 text-sm font-medium text-ink-2 group-hover:text-ink">
                      Open
                      <Icon name="arrowRight" size={16} className="transition-transform duration-200 group-hover:translate-x-0.5" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

export function StartScreen() {
  const { ready, household, setupDone, replaceHousehold, meta } = useApp();
  const replaceHome = useReplaceHome();
  const router = useRouter();
  const tariff = meta?.tariffs.find((t) => t.status === "verified");
  const inProgress = ready && household && !setupDone;
  // While a bill is being checked, it gets the whole width and nothing else competes with it.
  const [step, setStep] = useState<ImportStep>("pick");
  const reviewing = step === "review";

  const startByHand = async () => {
    if (household && !setupDone) {
      router.push("/setup/connection");
      return;
    }
    if (!household) {
      replaceHousehold(newHousehold(), false);
      router.push("/setup/connection");
      return;
    }
    await replaceHome(newHousehold(), { finished: false, to: "/setup/connection" });
  };

  return (
    <div className="space-y-10">
      <WizardProgress step={1} />
      <header className="max-w-2xl space-y-3">
        <h1 className="text-[2.125rem] leading-[1.08] sm:text-[2.625rem]">{reviewing ? "Check your bill" : "Upload your bill"}</h1>
        <p className="text-[1.0625rem] leading-7 text-ink-2">
          {reviewing
            ? "Here's what we read. You only need to look at anything we couldn't read clearly."
            : "Last month's bill, as a PDF or a photo. We read your company, load, units and past months from it, so you don't have to type them."}
        </p>
      </header>

      {ready && household && setupDone && !reviewing && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-rule bg-surface px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-sunken text-ink-2">
              <Icon name="home" size={18} />
            </span>
            <div>
              <p className="font-medium">{household.name}</p>
              <p className="text-sm text-ink-2">Already set up in this browser</p>
            </div>
          </div>
          <ButtonLink href="/plan" variant="primary">
            See my savings
          </ButtonLink>
        </div>
      )}

      <section aria-label="Your bill" className="max-w-4xl rounded-lg border border-rule bg-surface p-5 sm:p-7">
        <BillImport mode="new-home" onStepChange={setStep} />
      </section>

      {!reviewing && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.9375rem] text-ink-2">
          {inProgress ? `You started “${household?.name}” by hand.` : "No bill to hand?"}
          <Button variant="ghost" size="sm" onClick={startByHand}>
            {inProgress ? "Carry on" : "Enter your details yourself"}
            <Icon name="arrowRight" size={16} />
          </Button>
        </p>
      )}

      {!reviewing && <SampleHomes />}

      <Footnote className="max-w-3xl">
        {meta?.estimate_notice ?? "Results are estimates unless real-time meter data is available."}
        {tariff && (
          <>
            {" "}
            Rates from {tariff.source_ref}, in effect from {tariff.effective_from}. <TextLink href="/settings#sources">Sources and assumptions</TextLink>.
          </>
        )}
      </Footnote>
      <p className="sr-only">
        <Link href="/">Back to the homepage</Link>
      </p>
    </div>
  );
}
