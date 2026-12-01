/**
 * Python-compatibility helpers.
 *
 * The server was ported from Python/Flask. Clients (and the stored data) were
 * shaped by Python semantics that JavaScript does not share by default:
 *
 *  - round() is round-half-even on the exact binary value of the double.
 *  - statistics.mean() sums exactly (rational arithmetic) and returns an int
 *    when every input is an int and the mean is integral.
 *  - int and float are distinct types: json.dumps prints 72.0 for a float.
 *  - Flask's jsonify sorts keys, uses compact separators and escapes
 *    non-ASCII; SQLAlchemy's JSON column uses json.dumps defaults.
 *
 * Python floats are modelled with the PyFloat wrapper. Plain `number` means a
 * Python int (or a value whose int/float-ness does not reach the output).
 */

// ---------------------------------------------------------------------------
// int / float model
// ---------------------------------------------------------------------------

export class PyFloat {
  constructor(public readonly v: number) {}
  valueOf(): number {
    return this.v;
  }
  toJSON(): number {
    return this.v;
  }
}

/** A Python number: int (number) or float (PyFloat). */
export type PyNum = number | PyFloat;

/** Mark a value as a Python float. null/undefined pass through as null. */
export function F(x: number | PyFloat): PyFloat;
export function F(x: number | PyFloat | null | undefined): PyFloat | null;
export function F(x: number | PyFloat | null | undefined): PyFloat | null {
  if (x === null || x === undefined) return null;
  return x instanceof PyFloat ? x : new PyFloat(x);
}

export function isFloat(x: unknown): x is PyFloat {
  return x instanceof PyFloat;
}

/** Numeric value of a PyNum. */
export function nv(x: PyNum): number {
  return x instanceof PyFloat ? x.v : x;
}

/** Python `a op b` result type: float if either side is float. */
export function arith(result: number, ...operands: PyNum[]): PyNum {
  return operands.some(isFloat) ? new PyFloat(result) : result;
}

/** Python isinstance(v, int) and not isinstance(v, bool) for parsed JSON. */
export function isPyInt(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v);
}

// ---------------------------------------------------------------------------
// Exact rational helpers (BigInt)
// ---------------------------------------------------------------------------

/** Exact value of a finite double as mantissa * 2^exp (mantissa BigInt). */
function decompose(x: number): { m: bigint; e: number } {
  const buf = new DataView(new ArrayBuffer(8));
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0);
  const lo = buf.getUint32(4);
  const sign = hi >>> 31 ? -1n : 1n;
  const expBits = (hi >>> 20) & 0x7ff;
  let mant = (BigInt(hi & 0xfffff) << 32n) | BigInt(lo);
  let e: number;
  if (expBits === 0) {
    e = -1074;
  } else {
    mant |= 1n << 52n;
    e = expBits - 1075;
  }
  return { m: sign * mant, e };
}

/** Exact rational num/den (den > 0) for a finite double. */
function toRational(x: number): [bigint, bigint] {
  const { m, e } = decompose(x);
  if (e >= 0) return [m << BigInt(e), 1n];
  return [m, 1n << BigInt(-e)];
}

function absBig(a: bigint): bigint {
  return a < 0n ? -a : a;
}

function gcd(a: bigint, b: bigint): bigint {
  a = absBig(a);
  b = absBig(b);
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Round num/den to an integer, half to even. */
function roundHalfEvenRational(num: bigint, den: bigint): bigint {
  const neg = num < 0n;
  const n = absBig(num);
  let q = n / den;
  const r = n % den;
  const twice = 2n * r;
  if (twice > den || (twice === den && q % 2n === 1n)) q += 1n;
  return neg ? -q : q;
}

/** Correctly rounded (half-even) double nearest to num/den. */
function rationalToDouble(num: bigint, den: bigint): number {
  if (num === 0n) return 0;
  const neg = num < 0n;
  const n = absBig(num);
  // Pick a binary exponent so the quotient has exactly 53 significant bits
  // (or fewer for subnormals), then round half to even on the remainder.
  const bitLen = (v: bigint) => v.toString(2).length;
  let e = bitLen(n) - bitLen(den) - 53; // value ~ q * 2^e
  if (e < -1074) e = -1074;
  let q: bigint;
  let r: bigint;
  let d: bigint;
  for (;;) {
    let nn = n;
    d = den;
    if (e >= 0) d = den << BigInt(e);
    else nn = n << BigInt(-e);
    q = nn / d;
    r = nn % d;
    if (q >= 1n << 53n && e > -1074) {
      e += 1;
      continue;
    }
    if (q < 1n << 52n && e > -1074) {
      e -= 1;
      continue;
    }
    break;
  }
  const twice = 2n * r;
  if (twice > d || (twice === d && q % 2n === 1n)) q += 1n;
  const val = Number(q) * 2 ** e;
  return neg ? -val : val;
}

// ---------------------------------------------------------------------------
// round()
// ---------------------------------------------------------------------------

/** Python round(x) with no ndigits on a float: int, half to even. */
export function pyRoundInt(x: number): number {
  if (!Number.isFinite(x)) throw new Error("cannot round non-finite value");
  if (Number.isInteger(x)) return x + 0; // round(-0.0) == 0
  const [n, d] = toRational(x);
  return Number(roundHalfEvenRational(n, d)) + 0;
}

/** Python round(x, nd) on a float: float, half to even on the exact value. */
export function pyRoundFloat(x: number, nd: number): number {
  if (!Number.isFinite(x)) return x;
  const [n, d] = toRational(x);
  const p = 10n ** BigInt(nd);
  const q = roundHalfEvenRational(n * p, d);
  if (q === 0n) return x < 0 || Object.is(x, -0) ? -0 : 0;
  return Number(`${q}e-${nd}`);
}

/**
 * Python round(v, nd) on a PyNum: an int stays an int (round(int, n) is the
 * int itself for n >= 0), a float stays a float.
 */
export function pyRound(v: PyNum, nd: number): PyNum {
  if (v instanceof PyFloat) return new PyFloat(pyRoundFloat(v.v, nd));
  return v;
}

/** Python round(v) with no ndigits on a PyNum: always an int. */
export function pyRound0(v: PyNum): number {
  return v instanceof PyFloat ? pyRoundInt(v.v) : v;
}

// ---------------------------------------------------------------------------
// statistics.mean()
// ---------------------------------------------------------------------------

/**
 * statistics.mean: exact sum / n. Returns an int when every input is an int
 * and the mean is integral; otherwise a float (correctly rounded).
 */
export function pyMean(values: PyNum[]): PyNum {
  if (!values.length) throw new Error("mean requires at least one data point");
  let num = 0n;
  let den = 1n;
  let anyFloat = false;
  for (const v of values) {
    if (v instanceof PyFloat) anyFloat = true;
    const [n, d] = toRational(nv(v));
    num = num * d + n * den;
    den = den * d;
    const g = gcd(num, den) || 1n;
    num /= g;
    den /= g;
  }
  den *= BigInt(values.length);
  const g = gcd(num, den) || 1n;
  num /= g;
  den /= g;
  if (!anyFloat && den === 1n) return Number(num);
  return new PyFloat(rationalToDouble(num, den));
}

/** Python sum() over PyNums: int unless any float. */
export function pySum(values: PyNum[]): PyNum {
  let s = 0;
  let anyFloat = false;
  for (const v of values) {
    if (v instanceof PyFloat) anyFloat = true;
    s += nv(v);
  }
  return anyFloat ? new PyFloat(s) : s;
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

/** Python repr(float). */
export function floatRepr(x: number): string {
  if (Number.isNaN(x)) return "NaN";
  if (x === Infinity) return "Infinity";
  if (x === -Infinity) return "-Infinity";
  if (x === 0) return Object.is(x, -0) ? "-0.0" : "0.0";
  // Shortest round-trip digits, as JS and Python both compute them.
  const expo = x.toExponential(); // e.g. "-1.2345e+2"
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(expo);
  if (!m) return String(x);
  const sign = m[1];
  const digits = m[2] + (m[3] ?? "");
  const e10 = parseInt(m[4], 10); // value = 0.d1d2... * 10^(e10+1)
  const decpt = e10 + 1;
  // Python 'r' repr: exponent notation when decpt <= -4 or decpt > 16
  if (decpt > -4 && decpt <= 16) {
    if (decpt <= 0) return `${sign}0.${"0".repeat(-decpt)}${digits}`;
    if (decpt >= digits.length) return `${sign}${digits}${"0".repeat(decpt - digits.length)}.0`;
    return `${sign}${digits.slice(0, decpt)}.${digits.slice(decpt)}`;
  }
  const mant = digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
  const ee = decpt - 1;
  const es = ee < 0 ? `-${String(-ee).padStart(2, "0")}` : `+${String(ee).padStart(2, "0")}`;
  return `${sign}${mant}e${es}`;
}

/** Python f"{x:.Nf}" (round-half-even on the exact binary value). */
export function fmtFixed(x: PyNum, nd: number): string {
  const v = nv(x);
  const [n, d] = toRational(v);
  const p = 10n ** BigInt(nd);
  const q = roundHalfEvenRational(n * p, d);
  const neg = q < 0n || (q === 0n && (v < 0 || Object.is(v, -0)));
  const s = absBig(q).toString().padStart(nd + 1, "0");
  const body = nd > 0 ? `${s.slice(0, s.length - nd)}.${s.slice(s.length - nd)}` : s;
  return (neg ? "-" : "") + body;
}

/** "red" -> "Red", "dark blue" -> "Dark Blue" (Python str.capitalize per word). */
export function capitalize(w: string): string {
  if (!w) return w;
  return w[0].toUpperCase() + w.slice(1).toLowerCase();
}

export function normalizeTeeColor(color: unknown): string {
  return pyStr(color)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map(capitalize)
    .join(" ");
}

/** Python str() of a JSON-ish value (for messages and coercion). */
export function pyStr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (v instanceof PyFloat) return floatRepr(v.v);
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return `[${v.map(pyReprValue).join(", ")}]`;
  if (typeof v === "object") {
    return `{${Object.entries(v as Record<string, unknown>)
      .map(([k, x]) => `${pyReprValue(k)}: ${pyReprValue(x)}`)
      .join(", ")}}`;
  }
  return String(v);
}

/** Python repr() of a JSON-ish value. */
export function pyReprValue(v: unknown): string {
  if (typeof v === "string") {
    const q = v.includes("'") && !v.includes('"') ? '"' : "'";
    let s = v.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
    if (q === "'") s = s.replace(/'/g, "\\'");
    return q + s + q;
  }
  return pyStr(v);
}

/** datetime.now().strftime(fmt) for "%Y-%m-%d %H:%M" / "%Y-%m-%d". */
export function nowStamp(withTime: boolean): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  return withTime ? `${date} ${p(d.getHours())}:${p(d.getMinutes())}` : date;
}

// ---------------------------------------------------------------------------
// JSON
// ---------------------------------------------------------------------------

function escapeAscii(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ch = s[i];
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (ch === "\b") out += "\\b";
    else if (ch === "\f") out += "\\f";
    else if (c < 0x20 || c > 0x7e) out += "\\u" + c.toString(16).padStart(4, "0");
    else out += ch;
  }
  return out + '"';
}

interface DumpOpts {
  sortKeys: boolean;
  itemSep: string;
  keySep: string;
}

function dumpValue(v: unknown, o: DumpOpts): string {
  if (v === null || v === undefined) return "null";
  if (v === true) return "true";
  if (v === false) return "false";
  if (v instanceof PyFloat) return floatRepr(v.v);
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return floatRepr(v);
    // A non-integral JS number can only have come from a Python float.
    return Number.isInteger(v) ? String(v) : floatRepr(v);
  }
  if (typeof v === "string") return escapeAscii(v);
  if (Array.isArray(v)) return `[${v.map((x) => dumpValue(x, o)).join(o.itemSep)}]`;
  if (typeof v === "object") {
    let keys = Object.keys(v as object).filter((k) => (v as Record<string, unknown>)[k] !== undefined);
    if (o.sortKeys) keys = keys.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys
      .map((k) => escapeAscii(k) + o.keySep + dumpValue((v as Record<string, unknown>)[k], o))
      .join(o.itemSep)}}`;
  }
  return "null";
}

/** Flask jsonify body: sorted keys, compact, ASCII-escaped, trailing newline. */
export function pyJsonResponse(v: unknown): string {
  return dumpValue(v, { sortKeys: true, itemSep: ",", keySep: ":" }) + "\n";
}

/** SQLAlchemy JSON column text: json.dumps defaults. */
export function pyJsonColumn(v: unknown): string | null {
  // SQLAlchemy stores Python None as SQL NULL (none_as_null=False stores
  // JSON 'null'; but our models never write explicit None blobs except via
  // Column default, which is SQL NULL).
  if (v === undefined) return null;
  return dumpValue(v, { sortKeys: false, itemSep: ", ", keySep: ": " });
}

/**
 * json.loads that keeps Python float-ness: a number written with '.', 'e' or
 * 'E' becomes a PyFloat. Use only for blobs passed through verbatim.
 */
export function parseJsonPreservingFloats(text: string): unknown {
  return JSON.parse(text, function (this: unknown, _k: string, v: unknown, ctx?: { source?: string }) {
    if (typeof v === "number" && ctx?.source && /[.eE]/.test(ctx.source)) return new PyFloat(v);
    return v;
  } as (this: unknown, k: string, v: unknown) => unknown);
}

/** Recursively unwrap PyFloats into plain numbers. */
export function unwrapFloats<T>(v: T): T {
  if (v instanceof PyFloat) return v.v as unknown as T;
  if (Array.isArray(v)) return v.map(unwrapFloats) as unknown as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = unwrapFloats(x);
    return out as T;
  }
  return v;
}
