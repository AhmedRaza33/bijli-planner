"use client";

import { useId, useState, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from "react";
import { cx } from "@/lib/cx";
import { Icon } from "./icon";

// Form controls. Every control has a visible label (Field) or an aria-label; numbers are typed
// freely and only clean values are reported, exactly as on the first website.

const CONTROL =
  "w-full rounded-md border border-field bg-surface text-ink placeholder:text-ink-3 transition-[border-color,box-shadow] duration-150 hover:border-ink-3 focus:border-accent focus:outline-none focus:ring-3 focus:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-60 aria-invalid:border-bad aria-invalid:focus:ring-bad/20";

export function Field({ label, hint, help, error, children, className, as = "label" }: { label: ReactNode; hint?: ReactNode; help?: ReactNode; error?: ReactNode; children: ReactNode; className?: string; as?: "label" | "div" }) {
  const Tag = as;
  return (
    <Tag className={cx("flex min-w-0 flex-col gap-1.5", className)}>
      <span className="text-sm font-medium text-ink">
        {label}
        {hint && <span className="ml-1.5 font-normal text-ink-3">{hint}</span>}
      </span>
      {children}
      {help && <span className="text-[0.8125rem] leading-5 text-ink-3">{help}</span>}
      {error && <span className="text-[0.8125rem] leading-5 text-bad">{error}</span>}
    </Tag>
  );
}

export function TextInput({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx(CONTROL, "h-11 px-3 text-[0.9375rem]", className)} {...props} />;
}

export function TextArea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cx(CONTROL, "px-3 py-2.5 font-mono text-[0.8125rem] leading-6", className)} {...props} />;
}

interface NumberInputProps {
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  allowEmpty?: boolean;
  placeholder?: string;
  label?: string;
  id?: string;
  className?: string;
  invalid?: boolean;
}

/** A number box that lets people type freely ("1.", "") and only reports clean numbers. */
export function NumberInput({ value, onChange, min, max, step = 1, suffix, allowEmpty = false, placeholder, label, id, className, invalid: forced }: NumberInputProps) {
  const [text, setText] = useState(value == null ? "" : String(value));
  const [shown, setShown] = useState(value);
  // Follow outside changes (another field, a reset) without fighting what is being typed.
  if (value !== shown) {
    setShown(value);
    const parsed = text.trim() === "" ? null : Number(text);
    if (parsed !== value) setText(value == null ? "" : String(value));
  }
  const invalid = (() => {
    if (text.trim() === "") return !allowEmpty;
    const n = Number(text);
    return !Number.isFinite(n) || (min !== undefined && n < min) || (max !== undefined && n > max);
  })();
  const range = min !== undefined && max !== undefined ? `${min} to ${max}` : min !== undefined ? `at least ${min}` : max !== undefined ? `at most ${max}` : "";
  return (
    <div className={cx("relative", className)}>
      <input
        id={id}
        className={cx(CONTROL, "h-11 px-3 text-[0.9375rem] tabular-nums", suffix && "pr-14")}
        inputMode="decimal"
        value={text}
        placeholder={placeholder}
        aria-label={label}
        aria-invalid={invalid || forced || undefined}
        title={invalid && range ? `Enter a number, ${range}` : undefined}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          if (next.trim() === "") {
            if (allowEmpty) onChange(null);
            return;
          }
          const n = Number(next);
          if (Number.isFinite(n) && (min === undefined || n >= min) && (max === undefined || n <= max)) onChange(n);
        }}
        onBlur={() => {
          if (invalid) setText(value == null ? "" : String(value));
        }}
        step={step}
      />
      {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-ink-3">{suffix}</span>}
    </div>
  );
}

export function Select<T extends string | number>({
  value,
  onChange,
  options,
  label,
  className,
  ...rest
}: { value: T; onChange: (value: T) => void; options: { value: T; label: string }[]; label?: string; className?: string } & Omit<SelectHTMLAttributes<HTMLSelectElement>, "value" | "onChange">) {
  return (
    <div className={cx("relative", className)}>
      <select
        className={cx(CONTROL, "h-11 appearance-none truncate pl-3 pr-9 text-[0.9375rem]")}
        value={String(value)}
        aria-label={label}
        onChange={(e) => {
          const found = options.find((o) => String(o.value) === e.target.value);
          if (found) onChange(found.value);
        }}
        {...rest}
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="chevronDown" size={16} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-3" />
    </div>
  );
}

export function Segmented<T extends string | number>({
  value,
  onChange,
  options,
  label,
  size = "md",
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: ReactNode; disabled?: boolean }[];
  label: string;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cx("inline-flex max-w-full rounded-md bg-sunken p-1", className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={on}
            disabled={o.disabled}
            onClick={() => onChange(o.value)}
            className={cx(
              "flex-1 whitespace-nowrap rounded-[5px] font-medium transition-[background-color,color,box-shadow] duration-150 disabled:opacity-40",
              size === "sm" ? "h-7 px-2.5 text-[0.8125rem]" : "h-9 px-3.5 text-sm",
              on ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08),0_0_0_1px_var(--rule)]" : "text-ink-2 hover:text-ink",
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint, className }: { checked: boolean; onChange: (checked: boolean) => void; label: ReactNode; hint?: ReactNode; className?: string }) {
  const id = useId();
  return (
    <label htmlFor={id} className={cx("group flex cursor-pointer items-start gap-3", className)}>
      <span className="relative mt-0.5 inline-flex shrink-0">
        <input id={id} type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
        <span className="h-6 w-10 rounded-full border border-field bg-sunken transition-colors duration-150 peer-checked:border-btn peer-checked:bg-btn peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-bg" />
        <span className="absolute left-[3px] top-[3px] h-[18px] w-[18px] rounded-full bg-surface shadow-sm transition-transform duration-200 ease-out peer-checked:translate-x-4 peer-checked:bg-btn-ink" />
      </span>
      <span className="min-w-0 text-[0.9375rem] leading-6">
        {label}
        {hint && <span className="block text-[0.8125rem] leading-5 text-ink-3">{hint}</span>}
      </span>
    </label>
  );
}

export function Checkbox({ checked, onChange, label, className, ariaLabel }: { checked: boolean; onChange: (checked: boolean) => void; label?: ReactNode; className?: string; ariaLabel?: string }) {
  return (
    <label className={cx("inline-flex cursor-pointer items-center gap-2 text-sm", className)}>
      <span className="relative inline-flex h-[18px] w-[18px] shrink-0">
        <input
          type="checkbox"
          checked={checked}
          aria-label={ariaLabel}
          onChange={(e) => onChange(e.target.checked)}
          className="peer h-[18px] w-[18px] cursor-pointer appearance-none rounded-[4px] border border-field bg-surface transition-colors checked:border-btn checked:bg-btn"
        />
        <svg viewBox="0 0 24 24" aria-hidden className="pointer-events-none absolute inset-0 m-auto h-3 w-3 text-btn-ink opacity-0 peer-checked:opacity-100" fill="none" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      </span>
      {label}
    </label>
  );
}

export function Stepper({ value, onChange, min = 0, max = 99, label }: { value: number; onChange: (value: number) => void; min?: number; max?: number; label: string }) {
  const button = "flex h-9 w-9 items-center justify-center rounded-[5px] text-ink-2 transition-colors hover:bg-sunken hover:text-ink disabled:opacity-35";
  return (
    <div role="group" aria-label={label} className="inline-flex items-center rounded-md border border-field bg-surface p-0.5">
      <button type="button" className={button} aria-label={`Fewer: ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - 1))}>
        <Icon name="minus" size={16} />
      </button>
      <span aria-live="polite" className="w-8 text-center text-[0.9375rem] font-medium tabular-nums">
        {value}
      </span>
      <button type="button" className={button} aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + 1))}>
        <Icon name="plus" size={16} />
      </button>
    </div>
  );
}

export function HourSelect({ value, onChange, allow24 = false, label, className }: { value: number; onChange: (value: number) => void; allow24?: boolean; label?: string; className?: string }) {
  const hours = Array.from({ length: allow24 ? 25 : 24 }, (_, h) => h);
  const options = hours.map((h) => ({ value: h, label: `${String(h).padStart(2, "0")}:00` }));
  if (!hours.includes(value)) options.push({ value, label: `${String(Math.floor(value)).padStart(2, "0")}:${String(Math.round((value % 1) * 60)).padStart(2, "0")}` });
  return <Select value={value} onChange={onChange} options={options} label={label} className={className} />;
}
