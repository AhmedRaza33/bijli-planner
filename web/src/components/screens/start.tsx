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
          <h2 className="text-[1.375rem] leading-7">Or look around first</h2>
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
    <div className="space-y-12">
      <WizardProgress step={1} />
      <header className="max-w-2xl space-y-3">
        <h1 className="text-[2.125rem] leading-[1.08] sm:text-[2.625rem]">Set up your home</h1>
        <p className="text-[1.0625rem] leading-7 text-ink-2">The plan needs your connection and what you run. Most of it is on your electricity bill, so that&apos;s the quickest place to start.</p>
      </header>

      {ready && household && setupDone && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-rule bg-surface px-5 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-md bg-sunken text-ink-2">
              <Icon name="home" size={18} />
            </span>
            <div>
              <p className="font-medium">{household.name}</p>
              <p className="text-sm text-ink-2">Set up in this browser</p>
            </div>
          </div>
          <ButtonLink href="/plan" variant="primary">
            Open my plan
          </ButtonLink>
        </div>
      )}

      <div className={reviewing ? "grid grid-cols-1" : "grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-10"}>
        <section aria-labelledby="from-bill" className="rounded-lg border border-rule bg-surface p-5 sm:p-7">
          <div className="mb-5 space-y-1.5">
            <h2 id="from-bill" className="text-2xl leading-8">
              {reviewing ? "Check what was read" : "Start from your bill"}
            </h2>
            <p className="text-[0.9375rem] leading-6 text-ink-2">
              {reviewing
                ? "Every field says where its value came from. Correct anything that doesn't match the bill, fill in what's missing, then confirm."
                : "Your company, sanctioned load and a year of units are read from it. You check every field before anything is used."}
            </p>
          </div>
          <BillImport mode="new-home" onStepChange={setStep} />
        </section>

        <div className={reviewing ? "hidden" : "flex flex-col divide-y divide-rule border-y border-rule"}>
          <div className="space-y-3 py-6">
            <h2 className="text-xl leading-7">{inProgress ? `Carry on with “${household?.name}”` : "Fill it in yourself"}</h2>
            <p className="text-[0.9375rem] leading-6 text-ink-2">About ten minutes: your connection, solar and backup, appliances and past bills, one step at a time.</p>
            <Button onClick={startByHand}>
              {inProgress ? "Carry on" : "Start by hand"}
              <Icon name="arrowRight" size={18} />
            </Button>
          </div>
          <div className="space-y-3 py-6">
            <h2 className="text-xl leading-7">Just check a bill</h2>
            <p className="text-[0.9375rem] leading-6 text-ink-2">Two minutes. Enter the units and see every line of the bill worked out, with the tariff it uses.</p>
            <ButtonLink href="/quick-bill">
              Quick bill check
              <Icon name="arrowRight" size={18} />
            </ButtonLink>
          </div>
        </div>
      </div>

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
