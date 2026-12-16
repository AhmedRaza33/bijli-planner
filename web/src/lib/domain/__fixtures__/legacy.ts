// Outputs of the first website's helper functions (web/src/lib.ts and components/charts.tsx), recorded
// by running that code on fixed inputs before it was replaced. The parity tests compare against these.
import legacy from "./legacy-lib.json";

const SPECIAL: Record<string, number | undefined> = {
  __undefined__: undefined,
  __NaN__: Number.NaN,
  __Inf__: Number.POSITIVE_INFINITY,
  "__-Inf__": Number.NEGATIVE_INFINITY,
  "__-0__": -0,
};

/** Undo the encoding the recorder used for values JSON can't hold. */
export function decode(value: unknown): number | null | undefined {
  if (typeof value === "string" && value in SPECIAL) return SPECIAL[value];
  return value as number | null;
}

export default legacy;
