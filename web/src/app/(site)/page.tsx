import { DayStrip } from "@/components/marketing/day-strip";
import { PriceRibbon } from "@/components/marketing/price-ribbon";
import { Reveal } from "@/components/marketing/reveal";
import { ButtonLink, TextLink } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Badge } from "@/components/ui/page";
import type { Role, RunMode } from "@/lib/api/types";
import sample from "@/content/homepage-sample.json";
import { CLASS_LABEL, MONTHS, cap, hourLabel, num, rs } from "@/lib/domain/format";
import { ROLE_LABEL, RUN_LABEL } from "@/lib/domain/household";

// The homepage. Every figure on it comes from homepage-sample.json, which the planner itself
// computes (python -m api.homepage_sample); a test fails if the engine and the page disagree.

const month = MONTHS[sample.month - 1];
const peakShare = Math.round((sample.prices.peak / sample.prices.other - 1) * 100);
const [peakFrom, peakTo] = sample.prices.peak_window;
const cliff = sample.cliff;

function longDate(iso: string) {
  const [y, mo, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[mo - 1]} ${y}`;
}

function Receipt({ side, emphasis = false }: { side: (typeof cliff)["below"]; emphasis?: boolean }) {
  return (
    <div className={`rounded-md border bg-surface p-4 ${emphasis ? "border-ink/70" : "border-rule"}`}>
      <div className="flex items-center justify-between gap-2">
        <p className="font-medium">{num(side.units, 0)} units</p>
        <Badge tone={emphasis ? "bad" : "good"}>{cap(CLASS_LABEL[side.class] ?? side.class)}</Badge>
      </div>
      <ul className="mt-3 space-y-1.5 text-[0.8125rem] leading-5 text-ink-2">
        {side.lines.map((l) => (
          <li key={l.label} className="leader">
            <span>{l.label}</span>
            <span className="fill" />
            <span className="shrink-0 tabular-nums">{rs(l.amount)}</span>
          </li>
        ))}
      </ul>
      <p className="leader mt-3 border-t border-ink pt-2.5">
        <span className="text-sm font-medium">Payable</span>
        <span className="fill" />
        <span className="figure text-xl">{rs(side.payable)}</span>
      </p>
    </div>
  );
}

const STEPS = [
  {
    title: "Bring your bill",
    text: "Upload the PDF or a photo of last month's bill. Your DISCO, sanctioned load, units and twelve months of history are read on this device, and you check every field before it's used. Anything the bill doesn't show is left blank for you.",
  },
  {
    title: "Say what you run",
    text: "Pick appliances from a list with typical wattages, or type your own. Mark which must run at their usual time and which can move, and the hours they're allowed to.",
  },
  {
    title: "Get the day's plan, and the bill",
    text: "A short list for each day: what to run when, and why it's cheaper. Next to it, the month's bill worked out line by line, with your usual times beside the plan.",
  },
];

function BillGlimpse() {
  const fields: { label: string; value: string; found: boolean }[] = [
    { label: "Company", value: sample.home.utility, found: true },
    { label: "Sanctioned load", value: `${num(sample.home.sanctioned_load_kw)} kW`, found: true },
    { label: "Units this month", value: num(sample.bills.units.usual, 0), found: true },
    { label: "Peak units", value: num(sample.bills.peak_units.usual, 0), found: true },
    { label: "Due date", value: "Not on this copy", found: false },
  ];
  return (
    <div className="rounded-md border border-rule bg-surface p-4 text-[0.8125rem]">
      <p className="flex items-center justify-between text-ink-3">
        <span className="flex items-center gap-1.5">
          <Icon name="file" size={15} />
          bill-july.pdf
        </span>
        <span className="font-mono text-[0.6875rem] uppercase tracking-[0.06em]">Example</span>
      </p>
      <ul className="mt-3 divide-y divide-rule">
        {fields.map((f) => (
          <li key={f.label} className="flex items-center justify-between gap-3 py-2">
            <span className="text-ink-2">{f.label}</span>
            <span className="flex items-center gap-2">
              <span className={f.found ? "font-medium tabular-nums" : "text-ink-3"}>{f.value}</span>
              {f.found ? <Badge tone="accent">Read</Badge> : <Badge tone="warn">Fill in</Badge>}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ApplianceGlimpse() {
  const picks = ["Water motor, 1 HP", "Washing machine (semi-automatic)", "AC in lounge", "Fridge-freezer (about 350 L)"];
  const rows = picks.map((name) => sample.appliances.find((a) => a.name === name)).filter((a) => a !== undefined);
  return (
    <ul className="divide-y divide-rule rounded-md border border-rule bg-surface px-4 text-[0.8125rem]">
      {rows.map((a) => (
        <li key={a.name} className="flex items-center justify-between gap-3 py-3">
          <span className="min-w-0">
            <span className="block truncate font-medium">{a.name}</span>
            <span className="text-ink-3">{num(a.power_w, 0)} W</span>
          </span>
          <span className="flex shrink-0 flex-wrap justify-end gap-1.5">
            <Badge tone={a.role === "flexible" ? "accent" : a.role === "comfort" ? "sun" : "neutral"}>{ROLE_LABEL[a.role as Role]}</Badge>
            {a.role !== "essential" && a.run !== "fixed" && <Badge>{RUN_LABEL[a.run as RunMode]}</Badge>}
          </span>
        </li>
      ))}
    </ul>
  );
}

function PlanGlimpse() {
  const rows = [
    ...sample.moved.map((m) => ({ when: m.planned, what: m.name, note: `${rs(m.saving)} less` })),
    ...sample.actions.map((a) => ({ when: a.when.split(" and ")[0], what: a.title, note: "Cooler at peak" })),
  ].sort((a, b) => a.when.localeCompare(b.when));
  return (
    <div className="rounded-md border border-rule bg-surface text-[0.8125rem]">
      <p className="flex items-center justify-between border-b border-rule px-4 py-2.5 text-ink-3">
        <span>Today</span>
        <span className="font-mono text-[0.6875rem] uppercase tracking-[0.06em]">
          {month} {sample.year}
        </span>
      </p>
      <ul className="divide-y divide-rule px-4">
        {rows.map((r) => (
          <li key={r.what} className="flex items-baseline gap-3 py-2.5">
            <span className="w-[5.75rem] shrink-0 font-mono text-[0.75rem] tabular-nums text-ink-2">{r.when}</span>
            <span className="min-w-0 flex-1 truncate">{r.what}</span>
            <span className="shrink-0 text-good">{r.note}</span>
          </li>
        ))}
      </ul>
      <p className="leader border-t border-rule px-4 py-3">
        <span className="text-ink-2">This month</span>
        <span className="fill" />
        <span>
          <span className="figure text-lg">{rs(sample.bills.plan)}</span>
          <span className="text-ink-3"> instead of {rs(sample.bills.usual)}</span>
        </span>
      </p>
    </div>
  );
}

const GLIMPSES = [BillGlimpse, ApplianceGlimpse, PlanGlimpse];

const TRUST = [
  {
    label: "Rates",
    title: "Official tariffs, with their dates",
    text: (
      <>
        Every price comes from NEPRA&apos;s notified tariff, now{" "}
        <TextLink href={sample.tariff.source_url} external>
          {sample.tariff.source_ref}
        </TextLink>
        , in effect from {longDate(sample.tariff.effective_from)}. A new notification is entered, checked against the source and verified by a second person before it&apos;s used.
      </>
    ),
  },
  {
    label: "Method",
    title: "Exact, not a rule of thumb",
    text: (
      <>
        Each day is solved as a mixed-integer linear program: the cheapest schedule that keeps every rule, not a guess. <TextLink href="/algorithms">See how it works</TextLink>.
      </>
    ),
  },
  {
    label: "Your rules",
    title: "Nothing you need is moved",
    text: "Essential appliances run when you said. Flexible ones move only inside the hours you allow. A pre-cooled room is never warmer than it would have been.",
  },
  {
    label: "Estimates",
    title: "Estimates are called estimates",
    text: sample.estimate_notice,
  },
  {
    label: "Privacy",
    title: "Your bill stays on your device",
    text: "A bill you upload is read in your browser; the file isn't sent anywhere. Only the numbers you confirm are used to plan.",
  },
  {
    label: "Checks",
    title: "Tested against bills worked by hand",
    text: "The bill calculator is tested line by line against bills worked out by hand, and the plans against the same problems solved by other methods.",
  },
];

export default function Home() {
  return (
    <>
      {/* ------------------------------------------------------------------ hero */}
      <section className="mx-auto max-w-[76rem] px-5 pb-20 pt-10 sm:px-8 sm:pt-16 lg:pb-28 lg:pt-20">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-14">
          <div className="animate-enter space-y-7">
            <p className="eyebrow">Electricity planning for Pakistani homes</p>
            <h1 className="text-[3.25rem] leading-[1] tracking-[-0.03em] sm:text-[4rem] xl:text-[4.75rem]">
              Same home.
              <br />
              <em className="font-[420] italic">Smaller bill.</em>
            </h1>
            <p className="max-w-[34rem] text-lg leading-8 text-ink-2">
              Bijli planner reads your electricity bill, learns what you run, and plans each day around peak hours, the 200-unit line and your solar panels, without breaking a rule you set.
            </p>
            <div className="grid gap-3 sm:flex sm:flex-wrap">
              <ButtonLink href="/start" variant="primary" size="lg">
                Start from your bill
                <Icon name="arrowRight" size={18} />
              </ButtonLink>
              <ButtonLink href="/quick-bill" size="lg">
                Check a bill
              </ButtonLink>
            </div>
            <p className="max-w-[34rem] text-sm leading-6 text-ink-3">For every DISCO and K-Electric. Rates from NEPRA {sample.tariff.source_ref}.</p>
          </div>
          <div className="animate-enter [animation-delay:140ms]">
            <DayStrip />
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ why it saves */}
      <section id="why" className="border-t border-rule">
        <div className="mx-auto max-w-[76rem] px-5 py-20 sm:px-8 lg:py-28">
          <Reveal className="max-w-2xl space-y-4">
            <p className="eyebrow">Where the money goes</p>
            <h2 className="text-[2.25rem] leading-[1.08] sm:text-[2.875rem]">A unit doesn&apos;t always cost the same.</h2>
            <p className="text-lg leading-8 text-ink-2">Two rules in the tariff decide most household bills. The plan is built around both.</p>
          </Reveal>

          <div className="mt-14 grid grid-cols-1 gap-16 lg:grid-cols-2 lg:gap-0">
            <Reveal className="space-y-6 lg:border-r lg:border-rule lg:pr-12">
              <p className="font-mono text-xs uppercase tracking-[0.07em] text-ink-3">Time of use</p>
              <p className="figure text-[3.25rem] leading-none sm:text-[4rem]">{peakShare}% more</p>
              <p className="max-w-[32rem] text-[1.0625rem] leading-7 text-ink-2">
                for each unit used between {hourLabel(peakFrom)} and {hourLabel(peakTo)} in {month}, on a time-of-use meter (a sanctioned load of 5 kW or more).
              </p>
              <PriceRibbon slots={sample.slots} peakPrice={sample.prices.peak} otherPrice={sample.prices.other} />
              <p className="max-w-[32rem] text-[0.9375rem] leading-7 text-ink-2">
                The plan moves water pumping, washing and ironing into the hours your panels cover, and cools rooms a little before the peak so the AC can ease off during it.
              </p>
            </Reveal>

            <Reveal className="space-y-6 lg:pl-12" delay={0.08}>
              <p className="font-mono text-xs uppercase tracking-[0.07em] text-ink-3">The 200-unit line</p>
              <p className="figure text-[3.25rem] leading-none sm:text-[4rem]">+{rs(cliff.difference)}</p>
              <p className="max-w-[32rem] text-[1.0625rem] leading-7 text-ink-2">
                for one more unit. A protected {cliff.utility} home on {num(cliff.sanctioned_load_kw)} kW pays {rs(cliff.below.payable)} for {cliff.below.units} units in {month}, and{" "}
                {rs(cliff.above.payable)} for {cliff.above.units}: the whole bill moves to unprotected rates.
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                <Receipt side={cliff.below} />
                <Receipt side={cliff.above} emphasis />
              </div>
              <p className="max-w-[32rem] text-[0.9375rem] leading-7 text-ink-2">
                When a home is close to the line, the plan shows the cheapest way to stay under it. Protected means 200 units or less in each of the last six months; this example assumes the months
                before were the same.
              </p>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------ how it works */}
      <section id="how" className="border-t border-rule bg-surface-2">
        <div className="mx-auto max-w-[76rem] px-5 py-20 sm:px-8 lg:py-28">
          <Reveal className="max-w-2xl space-y-4">
            <p className="eyebrow">How it works</p>
            <h2 className="text-[2.25rem] leading-[1.08] sm:text-[2.875rem]">From last month&apos;s bill to tomorrow&apos;s plan.</h2>
          </Reveal>
          <ol className="mt-14 border-b border-rule">
            {STEPS.map((step, i) => {
              const Glimpse = GLIMPSES[i];
              return (
                <Reveal as="li" key={step.title} className="grid grid-cols-1 gap-6 border-t border-rule py-10 md:grid-cols-[4rem_minmax(0,1fr)] lg:grid-cols-[5rem_minmax(0,5fr)_minmax(0,6fr)] lg:gap-10">
                  <span className="figure text-[2.5rem] leading-none text-ink-3" aria-hidden>
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <div className="max-w-[30rem] space-y-3">
                    <h3 className="text-[1.625rem] leading-tight">
                      <span className="sr-only">Step {i + 1}: </span>
                      {step.title}
                    </h3>
                    <p className="text-[1.0625rem] leading-7 text-ink-2">{step.text}</p>
                  </div>
                  <div className="md:col-start-2 lg:col-start-auto">
                    <Glimpse />
                  </div>
                </Reveal>
              );
            })}
          </ol>
        </div>
      </section>

      {/* ------------------------------------------------------------------ trust */}
      <section id="trust" className="border-t border-rule">
        <div className="mx-auto grid max-w-[76rem] grid-cols-1 gap-12 px-5 py-20 sm:px-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] lg:py-28">
          <Reveal className="space-y-4 lg:sticky lg:top-28 lg:self-start">
            <p className="eyebrow">Why you can rely on it</p>
            <h2 className="text-[2.25rem] leading-[1.08] sm:text-[2.875rem]">Every number has a source.</h2>
            <p className="text-[1.0625rem] leading-7 text-ink-2">
              The rates, the rules and the method are all written down. <TextLink href="/settings#sources">Read the sources and assumptions</TextLink>.
            </p>
          </Reveal>
          <ul className="grid grid-cols-1 gap-x-10 sm:grid-cols-2">
            {TRUST.map((t, i) => (
              <Reveal as="li" key={t.title} delay={(i % 2) * 0.06} className="space-y-2 border-t border-rule py-7">
                <p className="font-mono text-[0.6875rem] uppercase tracking-[0.07em] text-ink-3">{t.label}</p>
                <h3 className="text-xl leading-snug">{t.title}</h3>
                <p className="text-[0.9375rem] leading-7 text-ink-2">{t.text}</p>
              </Reveal>
            ))}
          </ul>
        </div>
      </section>

      {/* ------------------------------------------------------------------ start */}
      <section className="px-3 pb-3 sm:px-5 sm:pb-5">
        <div className="mx-auto max-w-[78rem] overflow-hidden rounded-xl bg-btn text-btn-ink">
          <div className="grid grid-cols-1 gap-10 px-6 py-16 sm:px-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:py-20">
            <Reveal className="space-y-4">
              <h2 className="text-[2.25rem] leading-[1.05] sm:text-[3.25rem]">Start with last month&apos;s bill.</h2>
              <p className="max-w-[34rem] text-[1.0625rem] leading-7 opacity-75">A PDF or a photo works. It&apos;s read on this device, and you check every number before anything is planned.</p>
            </Reveal>
            <Reveal className="flex flex-wrap gap-3 lg:justify-end" delay={0.08}>
              <ButtonLink href="/start" variant="inverse" size="lg">
                Start from your bill
                <Icon name="arrowRight" size={18} />
              </ButtonLink>
              <ButtonLink href="/start#samples" variant="inverse-outline" size="lg">
                Try a sample home
              </ButtonLink>
            </Reveal>
          </div>
        </div>
      </section>
    </>
  );
}
