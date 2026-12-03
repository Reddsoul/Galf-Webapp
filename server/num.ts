import type { JsonObj } from "./types.js";

/**
 * Number and text helpers shared by the server.
 *
 * Rounding is half-to-even on the exact binary value of the double. That is
 * the rule every stored handicap, differential and stat was computed with, so
 * keeping it means existing numbers never shift. Use `roundTo` for any value
 * the app shows or stores; `toFixed` only for text in messages.
 */

/**
 * Round to `digits` decimals, ties to even, on the exact value of `x`.
 * 0.25 -> 0.2, 0.75 -> 0.8, 2.5 -> 2 (digits 0). 2.675 -> 2.67 (its double
 * is just below 2.675). Never returns -0.
 */
export function roundTo(x: number, digits = 0): number {
  if (!Number.isFinite(x) || Math.abs(x) >= 1e21) return x;
  // toFixed(100) is the exact decimal expansion of the double for any value
  // this app produces (and correctly rounded at 100 places beyond that).
  const [whole = "", frac = ""] = Math.abs(x).toFixed(100).split(".");
  const rest = frac.slice(digits);
  let n = BigInt(whole + frac.slice(0, digits));
  const tie = /^50*$/.test(rest);
  const first = rest.charAt(0);
  if (first > "5" || (first === "5" && (!tie || n % 2n === 1n))) n += 1n;
  const v = Number(`${n}e-${digits}`);
  return x < 0 && v !== 0 ? -v : v;
}

/**
 * `a[i]` for an index the caller already knows is in range (taken from the array's own keys,
 * a bounds check, or a parallel array). Type-only: same runtime behaviour as `a[i]`.
 */
export function nth<T>(a: readonly T[], i: number): T {
  return a[i] as T;
}

/** Arithmetic mean; callers round the result with `roundTo`. */
export function mean(values: number[]): number {
  if (!values.length) throw new Error("mean of an empty list");
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Local date "YYYY-MM-DD", or "YYYY-MM-DD HH:MM" with `withTime`. */
export function localStamp(withTime: boolean): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${date} ${p(d.getHours())}:${p(d.getMinutes())}` : date;
}

/** "red" -> "Red", "DARK blue" -> "Dark blue" (first letter up, rest down). */
export function capitalize(w: string): string {
  return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w;
}

/** Canonical tee color: trimmed, single-spaced, each word capitalized ("dark blue" -> "Dark Blue"). */
export function normalizeTeeColor(color: unknown): string {
  return String(color ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(capitalize)
    .join(" ");
}

/** Text of a JSON-ish value for messages and string fields: strings as-is, everything else as JSON. */
export function asText(v: unknown): string {
  if (typeof v === "string") return v;
  if (v === undefined) return "";
  return JSON.stringify(v);
}

/** "Has a value": false for null, false, 0, "", [] and {}. */
export function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === "") return false;
  if (typeof v === "number") return v !== 0;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "object") return Object.keys(v as object).length > 0;
  return true;
}

/** o[key], or `def` when the key is absent (a present null stays null). */
export function get(o: JsonObj, key: string, def: unknown = null): any {
  return Object.hasOwn(o, key) ? o[key] : def;
}

/** Stable sort by key (equal keys keep their order, also when descending). */
export function sortBy<T>(arr: T[], key: (x: T) => string | number, descending = false): T[] {
  const dir = descending ? -1 : 1;
  return [...arr].sort((a, c) => {
    const ka = key(a);
    const kc = key(c);
    return ka < kc ? -dir : ka > kc ? dir : 0;
  });
}
