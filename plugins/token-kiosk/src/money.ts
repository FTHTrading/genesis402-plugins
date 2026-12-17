// Integer-only USD / micro-USDC money math (1 USD = 1_000_000 micro-USDC).
// All amounts, caps, and balances stay in bigint without floating-point math.

export const MICRO_USDC_PER_USD = 1_000_000n;
export const MIN_TOPUP_MICRO_USDC = 1_000_000n; // $1.00 minimum per Token Kiosk OpenAPI
export const DEFAULT_MAX_TOPUP_MICRO_USDC = 100_000_000n; // $100.00 built-in hard cap

const USD_DECIMAL_RE = /^(\d+)(?:\.(\d{1,6}))?$/;
const ATOMIC_INT_RE = /^\d+$/;

/**
 * Parse an exact USD decimal string (up to 6 decimal places, e.g. "5", "5.00", "1.25")
 * into integer micro-USDC (1_000_000n per $1). Rejects negatives, scientific notation,
 * or more than 6 fractional digits.
 */
export function parseUsdToMicroUsdc(raw: string): bigint | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  const m = USD_DECIMAL_RE.exec(s);
  if (!m) return null;
  const whole = BigInt(m[1]);
  const frac = BigInt((m[2] ?? "").padEnd(6, "0"));
  return whole * MICRO_USDC_PER_USD + frac;
}

/**
 * Parse an integer micro-USDC value from bigint, digit string, or integer number
 * within Number.MAX_SAFE_INTEGER. Returns null for floats, negatives, or invalid inputs.
 */
export function parseAtomicMicroUsdc(raw: unknown): bigint | null {
  if (typeof raw === "bigint") {
    return raw >= 0n ? raw : null;
  }
  if (typeof raw === "string") {
    const s = raw.trim();
    return ATOMIC_INT_RE.test(s) ? BigInt(s) : null;
  }
  if (typeof raw === "number") {
    return Number.isSafeInteger(raw) && raw >= 0 ? BigInt(raw) : null;
  }
  return null;
}

/**
 * Enforce the built-in top-up cap: min(DEFAULT_MAX_TOPUP_MICRO_USDC, maxTopupMicroUsdc).
 * Caller config can only lower the cap; invalid or non-positive values return null (no payment).
 */
export function effectiveTopupCapMicroUsdc(maxTopupMicroUsdc?: bigint | string | null): bigint | null {
  if (maxTopupMicroUsdc === undefined || maxTopupMicroUsdc === null) {
    return DEFAULT_MAX_TOPUP_MICRO_USDC;
  }
  if (typeof maxTopupMicroUsdc !== "bigint" && typeof maxTopupMicroUsdc !== "string") {
    return null;
  }
  const parsed = parseAtomicMicroUsdc(maxTopupMicroUsdc);
  if (parsed === null || parsed <= 0n) return null;
  return parsed < DEFAULT_MAX_TOPUP_MICRO_USDC ? parsed : DEFAULT_MAX_TOPUP_MICRO_USDC;
}

/**
 * Format non-negative integer micro-USDC as an exact decimal string without trailing zeros
 * (e.g. 5_000_000n -> "5", 1_500_000n -> "1.5", 4_847_848n -> "4.847848").
 */
export function formatMicroUsdc(micro: bigint): string {
  if (micro < 0n) throw new RangeError("micro-USDC amount must be non-negative");
  const whole = micro / MICRO_USDC_PER_USD;
  const rem = micro % MICRO_USDC_PER_USD;
  if (rem === 0n) return whole.toString();
  const frac = rem.toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole.toString()}.${frac}`;
}

/**
 * Format non-negative integer micro-USDC as a display USD label with at least two decimals
 * (e.g. 5_000_000n -> "$5.00", 4_847_848n -> "$4.847848").
 */
export function formatUsdLabel(micro: bigint): string {
  if (micro < 0n) throw new RangeError("micro-USDC amount must be non-negative");
  const whole = micro / MICRO_USDC_PER_USD;
  const rem = micro % MICRO_USDC_PER_USD;
  const rawFrac = rem.toString().padStart(6, "0");
  const trimmed = rawFrac.replace(/0+$/, "");
  const frac = trimmed.length >= 2 ? trimmed : rawFrac.slice(0, 2);
  return `$${whole.toString()}.${frac}`;
}

/**
 * Serialize `{"amount":<exact-decimal>}` directly from integer micro-USDC
 * without converting through a floating-point JS Number.
 */
export function buildTopupRequestBody(microUsdc: bigint): string {
  if (microUsdc < MIN_TOPUP_MICRO_USDC) {
    throw new RangeError("top-up amount must be at least 1_000_000 micro-USDC ($1.00)");
  }
  return `{"amount":${formatMicroUsdc(microUsdc)}}`;
}
