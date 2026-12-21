import { Reveal } from "@/components/marketing/reveal";
import { ButtonLink } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import sample from "@/content/homepage-sample.json";
import { MONTHS, rs } from "@/lib/domain/format";

// The homepage: what the planner is, what it does for a home, and one way in. The example figures
// come from homepage-sample.json, which the planner itself computes (python -m api.homepage_sample).

const month = MONTHS[sample.month - 1];

const BENEFITS: { icon: IconName; title: string; text: string }[] = [
  {
    icon: "clock",
    title: "Run things at the cheaper time",
    text: "Some hours cost more than others. We tell you when to run the water motor, the washing machine and the iron so the same work costs less.",
  },
  {
    icon: "sun",
    title: "Get more out of your solar",
    text: "If you have panels, we move work into the sunny hours so you use your own power instead of buying it from the grid.",
  },
  {
    icon: "bill",
    title: "Stay under the 200-unit line",
    text: "One unit over 200 can put the whole bill on higher rates. When you're close, we show the easiest way to stay under it.",
  },
];

const STEPS = [
  { title: "Upload your bill", text: "A PDF or a photo. We read it on your phone and only ask about what we couldn't read." },
  { title: "Tell us about your solar", text: "How many panels, and whether you have batteries. Skip it if you have none." },
  { title: "Add your appliances", text: "Pick from a list. Typical power and hours are already filled in." },
  { title: "See your savings", text: "How much you can save each month, and the few changes that get you there." },
];

function ExampleCard() {
  const tips = sample.moved.slice(0, 3);
  return (
    <div className="rounded-xl border border-rule bg-surface p-6 shadow-sm sm:p-7">
      <p className="flex items-center justify-between text-sm text-ink-3">
        <span>
          Example: a {sample.home.city} home, {month}
        </span>
        <span className="font-mono text-[0.6875rem] uppercase tracking-[0.06em]">Estimate</span>
      </p>
      <p className="mt-5 text-sm text-ink-2">They could save</p>
      <p className="figure text-[3rem] leading-none text-good sm:text-[3.5rem]">{rs(sample.bills.saving)}</p>
      <p className="mt-2 text-[0.9375rem] text-ink-2">
        a month: {rs(sample.bills.plan)} instead of {rs(sample.bills.usual)}
      </p>
      <ul className="mt-6 space-y-3 border-t border-rule pt-5">
        {tips.map((t) => (
          <li key={t.name} className="flex items-start gap-3 text-[0.9375rem] leading-6">
            <Icon name="check" size={18} className="mt-0.5 shrink-0 text-good" />
            <span>
              Run the <span className="font-medium">{t.name.split(" (")[0].split(",")[0].toLowerCase()}</span> at {t.planned.replace("-", "–")} instead of {t.usual.split("-")[0]}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function Home() {
  return (
    <>
      <section className="mx-auto max-w-[76rem] px-5 pb-16 pt-10 sm:px-8 sm:pt-16 lg:pb-24 lg:pt-20">
        <div className="grid grid-cols-1 items-center gap-12 lg:grid-cols-[minmax(0,6fr)_minmax(0,5fr)] lg:gap-16">
          <div className="animate-enter space-y-7">
            <p className="eyebrow">For homes in Pakistan</p>
            <h1 className="text-[3rem] leading-[1.02] tracking-[-0.03em] sm:text-[3.75rem] xl:text-[4.25rem]">
              Pay less for the
              <br />
              <em className="font-[420] italic">same electricity.</em>
            </h1>
            <p className="max-w-[34rem] text-lg leading-8 text-ink-2">
              Upload your electricity bill, tell us about your solar and appliances, and see how much you can save each month, with the few simple changes that get you there.
            </p>
            <div className="space-y-4">
              <ButtonLink href="/start" variant="primary" size="lg">
                Save on your bill
                <Icon name="arrowRight" size={18} />
              </ButtonLink>
              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-ink-3">
                <li className="flex items-center gap-1.5">
                  <Icon name="check" size={15} />
                  Free
                </li>
                <li className="flex items-center gap-1.5">
                  <Icon name="lock" size={15} />
                  Your bill stays on your device
                </li>
                <li className="flex items-center gap-1.5">
                  <Icon name="clock" size={15} />
                  About 5 minutes
                </li>
              </ul>
            </div>
          </div>
          <div className="animate-enter [animation-delay:140ms]">
            <ExampleCard />
          </div>
        </div>
      </section>

      <section id="benefits" className="border-t border-rule">
        <div className="mx-auto max-w-[76rem] px-5 py-16 sm:px-8 lg:py-24">
          <Reveal className="max-w-2xl space-y-3">
            <p className="eyebrow">How it helps</p>
            <h2 className="text-[2.125rem] leading-[1.1] sm:text-[2.625rem]">A unit doesn&apos;t always cost the same.</h2>
          </Reveal>
          <ul className="mt-12 grid grid-cols-1 gap-6 md:grid-cols-3">
            {BENEFITS.map((b, i) => (
              <Reveal as="li" key={b.title} delay={i * 0.06} className="space-y-3 rounded-lg border border-rule bg-surface p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-md bg-sunken text-ink-2">
                  <Icon name={b.icon} size={20} />
                </span>
                <h3 className="text-xl leading-snug">{b.title}</h3>
                <p className="text-[0.9375rem] leading-7 text-ink-2">{b.text}</p>
              </Reveal>
            ))}
          </ul>
        </div>
      </section>

      <section id="how" className="border-t border-rule bg-surface-2">
        <div className="mx-auto max-w-[76rem] px-5 py-16 sm:px-8 lg:py-24">
          <Reveal className="max-w-2xl space-y-3">
            <p className="eyebrow">How it works</p>
            <h2 className="text-[2.125rem] leading-[1.1] sm:text-[2.625rem]">Four short steps.</h2>
          </Reveal>
          <ol className="mt-12 grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s, i) => (
              <Reveal as="li" key={s.title} delay={i * 0.05} className="space-y-2 border-t border-ink/20 pt-5">
                <span className="figure text-[2rem] leading-none text-ink-3" aria-hidden>
                  {i + 1}
                </span>
                <h3 className="text-lg leading-snug">
                  <span className="sr-only">Step {i + 1}: </span>
                  {s.title}
                </h3>
                <p className="text-[0.9375rem] leading-6 text-ink-2">{s.text}</p>
              </Reveal>
            ))}
          </ol>
        </div>
      </section>

      <section className="px-3 pb-3 sm:px-5 sm:pb-5">
        <div className="mx-auto max-w-[78rem] overflow-hidden rounded-xl bg-btn text-btn-ink">
          <div className="grid grid-cols-1 gap-8 px-6 py-14 sm:px-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:items-end lg:py-16">
            <Reveal className="space-y-3">
              <h2 className="text-[2rem] leading-[1.08] sm:text-[2.75rem]">Start with last month&apos;s bill.</h2>
              <p className="max-w-[34rem] text-[1.0625rem] leading-7 opacity-75">
                Works with every DISCO and K-Electric, at NEPRA&apos;s official rates ({sample.tariff.source_ref}). All results are estimates.
              </p>
            </Reveal>
            <Reveal className="flex flex-wrap gap-3 lg:justify-end" delay={0.08}>
              <ButtonLink href="/start" variant="inverse" size="lg">
                Save on your bill
                <Icon name="arrowRight" size={18} />
              </ButtonLink>
              <ButtonLink href="/start#samples" variant="inverse-outline" size="lg">
                See an example home
              </ButtonLink>
            </Reveal>
          </div>
        </div>
      </section>
    </>
  );
}
