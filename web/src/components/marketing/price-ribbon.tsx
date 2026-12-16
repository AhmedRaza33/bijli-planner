import { fixed, hourLabel } from "@/lib/domain/format";

/** The 24 hours of a time-of-use day as a strip of prices: the peak hours stand out in ink. */
export function PriceRibbon({ slots, peakPrice, otherPrice }: { slots: { time: string; peak: boolean }[]; peakPrice: number; otherPrice: number }) {
  const start = slots.findIndex((s) => s.peak);
  const end = slots.findLastIndex((s) => s.peak) + 1;
  return (
    <figure className="space-y-2">
      <div
        role="img"
        aria-label={`Peak from ${hourLabel(start)} to ${hourLabel(end)} at Rs ${fixed(peakPrice, 2)} a unit; Rs ${fixed(otherPrice, 2)} at every other hour.`}
        className="grid grid-cols-24 gap-[2px]"
      >
        {slots.map((s) => (
          <span key={s.time} className={`h-10 rounded-[3px] ${s.peak ? "bg-ink" : "bg-sunken"}`} />
        ))}
      </div>
      <div className="relative h-4 font-mono text-[0.6875rem] text-ink-3" aria-hidden>
        <span className="absolute left-0">00:00</span>
        <span className="absolute -translate-x-1/2" style={{ left: `${(start / 24) * 100}%` }}>
          {hourLabel(start)}
        </span>
        <span className="absolute -translate-x-1/2" style={{ left: `${(end / 24) * 100}%` }}>
          {hourLabel(end)}
        </span>
      </div>
      <figcaption className="flex flex-wrap gap-x-5 gap-y-1 pt-1 text-[0.8125rem] text-ink-2">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[2px] bg-ink" />
          Peak, Rs {fixed(peakPrice, 2)} a unit
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-[2px] bg-sunken ring-1 ring-rule-strong/60" />
          Other hours, Rs {fixed(otherPrice, 2)}
        </span>
      </figcaption>
    </figure>
  );
}
