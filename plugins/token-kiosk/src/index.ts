// genesis402-token-kiosk: GAIB Token Kiosk provider adapter for Genesis402.
// Supports x402 stablecoin top-ups (Base & Arbitrum USDC/USDT), optional pre-payment Genesis402
// payee checks, SIWE API key provisioning, balance/usage queries, and OpenAI-compatible inference.
// Never holds, reads, or asks for private keys.
import {
  BRAND,
  DATA_LINE,
  DISCLAIMER,
  MAY_BE_TAKEN,
  MAX_PASSTHROUGH_CHARS,
  MPP_REFUSED,
  NO_KEYS,
  QUOTE_CHANGED,
  cleanText,
  decodePaymentHeader,
  laneMatches,
  runCheck,
} from "./vendor/check-core.mjs";
import type { CheckOutcome, Payer } from "./vendor/check-core.mjs";
import {
  DEFAULT_MAX_TOPUP_MICRO_USDC,
  MICRO_USDC_PER_USD,
  MIN_TOPUP_MICRO_USDC,
  buildTopupRequestBody,
  effectiveTopupCapMicroUsdc,
  formatMicroUsdc,
  formatUsdLabel,
  parseAtomicMicroUsdc,
  parseUsdToMicroUsdc,
} from "./money.ts";

export {
  BRAND,
  DATA_LINE,
  DEFAULT_MAX_TOPUP_MICRO_USDC,
  DISCLAIMER,
  MAY_BE_TAKEN,
  MICRO_USDC_PER_USD,
  MIN_TOPUP_MICRO_USDC,
  MPP_REFUSED,
  NO_KEYS,
  QUOTE_CHANGED,
  buildTopupRequestBody,
  effectiveTopupCapMicroUsdc,
  formatMicroUsdc,
  formatUsdLabel,
  parseAtomicMicroUsdc,
  parseUsdToMicroUsdc,
  runCheck,
};
export type { CheckOutcome, Payer };

export const DEFAULT_TOKEN_KIOSK_ORIGIN = "https://api-token-kiosk.gaib.ai";
export const STAGING_TOKEN_KIOSK_ORIGIN = "https://agent-router.gaib.cloud";
export const DEFAULT_SIWE_DOMAIN = "token-kiosk.gaib.ai";
export const DEFAULT_BASE_CHAIN_ID = 8453;

export const HEALTH_PATH = "/health";
export const MODELS_PATH = "/v1/models";
export const PRICINGS_PATH = "/v1/pricings";
export const TOPUP_PATH = "/v1/topup";
export const CHAT_COMPLETIONS_PATH = "/v1/chat/completions";
export const AUTH_NONCE_PATH = "/v1/auth/nonce";
export const AUTH_KEYS_PATH = "/v1/auth/keys";

export const MAX_BODY_BYTES = 256 * 1024;
export const MAX_CATALOG_BYTES = 2 * 1024 * 1024;

export type TokenKioskAssetSymbol = "USDC" | "USDT";
export type TokenKioskTransferMethod = "eip3009" | "permit2";

export interface TokenKioskLaneSpec {
  network: "eip155:8453" | "eip155:42161";
  networkLabel: "Base" | "Arbitrum";
  asset: string;
  assetSymbol: TokenKioskAssetSymbol;
  transferMethod: TokenKioskTransferMethod;
}

export const TOKEN_KIOSK_LANES: readonly TokenKioskLaneSpec[] = [
  {
    network: "eip155:8453",
    networkLabel: "Base",
    asset: "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    assetSymbol: "USDC",
    transferMethod: "eip3009",
  },
  {
    network: "eip155:8453",
    networkLabel: "Base",
    asset: "0xfde4c96c8593536e31f229ea8f37b2ada2699bb2",
    assetSymbol: "USDT",
    transferMethod: "permit2",
  },
  {
    network: "eip155:42161",
    networkLabel: "Arbitrum",
    asset: "0xaf88d065e77c8cc2239327c5edb3a432268e5831",
    assetSymbol: "USDC",
    transferMethod: "eip3009",
  },
  {
    network: "eip155:42161",
    networkLabel: "Arbitrum",
    asset: "0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9",
    assetSymbol: "USDT",
    transferMethod: "permit2",
  },
];

const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const ATOMIC_RE = /^\d+$/;
const NONCE_RE = /^[A-Za-z0-9]{8,}$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const lc = (v: unknown): string => String(v ?? "").toLowerCase();
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function originOf(raw: unknown): string | null {
  let u: URL;
  try {
    u = new URL(String(raw));
  } catch {
    return null;
  }
  if (u.protocol === "https:") return u.origin;
  if (u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname)) return u.origin;
  return null;
}

function resolveOrigin(raw?: string): string | null {
  return originOf(raw ?? DEFAULT_TOKEN_KIOSK_ORIGIN);
}

function isRedirect(res: Response | null | undefined): boolean {
  return !!res && ((res.status >= 300 && res.status < 400) || res.type === "opaqueredirect");
}

function redirectMessage(status: number): string {
  return `Token Kiosk answered with a redirect (HTTP ${status || "3xx"}). Redirects are never followed, so nothing was sent onward.`;
}

function b64json(s: string | null): unknown {
  if (!s) return null;
  try {
    return JSON.parse(Buffer.from(String(s), "base64").toString("utf8"));
  } catch {
    return null;
  }
}

function deepClean(v: unknown, depth = 0): unknown {
  if (v === null || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v))) return v;
  if (typeof v === "string") return cleanText(v);
  if (depth >= 4) return undefined;
  if (Array.isArray(v)) return v.slice(0, 200).map((x) => deepClean(x, depth + 1));
  if (typeof v === "object" && v !== null) {
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(v).slice(0, 60)) {
      const c = deepClean((v as Record<string, unknown>)[k], depth + 1);
      if (c !== undefined) out[cleanText(k, 64)] = c;
    }
    return out;
  }
  return undefined;
}

function boundedClean(v: unknown, what: string): Record<string, unknown> | null {
  const c = deepClean(v);
  if (!isObj(c)) return null;
  return JSON.stringify(c).length <= MAX_PASSTHROUGH_CHARS
    ? c
    : { omitted: `The ${what} was larger than ${MAX_PASSTHROUGH_CHARS / 1024} KB and was omitted.` };
}

async function readBytesBounded(
  res: Response,
  maxBytes = MAX_BODY_BYTES
): Promise<{ bytes: Uint8Array | null; tooLarge?: boolean }> {
  const len = Number(res.headers.get("content-length"));
  if (Number.isFinite(len) && len > maxBytes) {
    try {
      void res.body?.cancel();
    } catch {
      /* ignore */
    }
    return { bytes: null, tooLarge: true };
  }
  if (!res.body) return { bytes: new Uint8Array(0) };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        void reader.cancel();
      } catch {
        /* ignore */
      }
      return { bytes: null, tooLarge: true };
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buf.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { bytes: buf };
}

async function readJsonBounded(
  res: Response,
  maxBytes = MAX_BODY_BYTES
): Promise<{ json: unknown; tooLarge?: boolean }> {
  const { bytes, tooLarge } = await readBytesBounded(res, maxBytes);
  if (tooLarge || !bytes) return { json: null, tooLarge: !!tooLarge };
  if (bytes.byteLength === 0) return { json: null };
  try {
    return { json: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { json: null };
  }
}

function settlementOf(res: Response): Record<string, unknown> | null {
  const h = res.headers.get("payment-response") || res.headers.get("x-payment-response");
  return h ? boundedClean(b64json(h), "settlement") : null;
}

const isMppCredential = (headers: Headers): boolean =>
  /^\s*payment\b/i.test(headers.get("authorization") || "") || headers.get("payment-authorization") !== null;

export interface TopupQuote {
  atomic: string;
  microUsdc: bigint;
  usdFormatted: string;
  network: "eip155:8453" | "eip155:42161";
  networkLabel: "Base" | "Arbitrum";
  asset: string;
  assetSymbol: TokenKioskAssetSymbol;
  transferMethod: TokenKioskTransferMethod;
  payTo: string;
  scheme: "exact";
  maxTimeoutSeconds?: number;
}

export interface TopupChallenge {
  accepts: Array<Record<string, unknown>>;
  x402Version?: number;
}

/** Decode an x402 v2 challenge from a 402 response (`payment-required` header first, body fallback). */
export function decodeTopupChallenge(headerValue: string | null, body: unknown): TopupChallenge | null {
  if (headerValue) {
    const j = b64json(headerValue);
    if (isObj(j) && Array.isArray(j.accepts)) {
      return j as unknown as TopupChallenge;
    }
  }
  if (isObj(body) && Array.isArray(body.accepts)) {
    return body as unknown as TopupChallenge;
  }
  return null;
}

function normalizeNetworkFilter(raw?: string): string | undefined {
  if (!raw) return undefined;
  const s = raw.trim().toLowerCase();
  if (s === "base" || s === "eip155:8453") return "eip155:8453";
  if (s === "arbitrum" || s === "eip155:42161") return "eip155:42161";
  return s;
}

export interface SelectQuoteOptions {
  network?: string;
  assetSymbol?: TokenKioskAssetSymbol;
  expectedMicroUsdc?: bigint;
}

/**
 * Filter served 402 lanes to recognized Token Kiosk USDC/USDT exact lanes and pick the selected quote.
 * Preference order: Base USDC -> Base USDT -> Arbitrum USDC -> Arbitrum USDT.
 */
export function selectTopupQuote(
  challenge: TopupChallenge | null,
  opts: SelectQuoteOptions = {}
): { quote: TopupQuote; allLanes: TopupQuote[] } | null {
  if (!challenge || !Array.isArray(challenge.accepts)) return null;
  const bySpec: TopupQuote[] = [];
  for (const spec of TOKEN_KIOSK_LANES) {
    for (const rawLane of challenge.accepts) {
      if (!isObj(rawLane)) continue;
      if (rawLane.scheme !== "exact") continue;
      if (rawLane.network !== spec.network) continue;
      if (lc(rawLane.asset) !== lc(spec.asset)) continue;
      if (typeof rawLane.payTo !== "string" || !EVM_RE.test(rawLane.payTo)) continue;
      const atomicRaw = rawLane.amount ?? rawLane.maxAmountRequired;
      const atomic = typeof atomicRaw === "string" || typeof atomicRaw === "number" ? String(atomicRaw) : "";
      if (!ATOMIC_RE.test(atomic)) continue;
      const microUsdc = BigInt(atomic);
      if (opts.expectedMicroUsdc !== undefined && microUsdc !== opts.expectedMicroUsdc) continue;
      const timeout = typeof rawLane.maxTimeoutSeconds === "number" && Number.isFinite(rawLane.maxTimeoutSeconds)
        ? rawLane.maxTimeoutSeconds
        : undefined;
      bySpec.push({
        atomic,
        microUsdc,
        usdFormatted: formatUsdLabel(microUsdc),
        network: spec.network,
        networkLabel: spec.networkLabel,
        asset: String(rawLane.asset),
        assetSymbol: spec.assetSymbol,
        transferMethod: spec.transferMethod,
        payTo: cleanText(rawLane.payTo, 100),
        scheme: "exact",
        ...(timeout !== undefined ? { maxTimeoutSeconds: timeout } : {}),
      });
    }
  }
  if (!bySpec.length) return null;
  const wantNet = normalizeNetworkFilter(opts.network);
  const wantSym = opts.assetSymbol;
  const filtered = bySpec.filter(
    (q) => (!wantNet || q.network === wantNet) && (!wantSym || q.assetSymbol === wantSym)
  );
  if (!filtered.length) return null;
  return { quote: filtered[0], allLanes: bySpec };
}

function quoteAsPrice(quote: TopupQuote) {
  return {
    usd: 0,
    atomic: quote.atomic,
    network: quote.network,
    asset: quote.asset,
    pay_to: quote.payTo,
  };
}

/**
 * Decode an x402 v2 payment header and check that `accepted` and the signed authorization
 * (both ERC-3009 `eip3009` and Permit2 `permit2`) match the quoted atomic amount and `payTo`.
 */
export function checkSignedTopupPayment(header: string, quote: TopupQuote): { ok: boolean; invalid: boolean } {
  const p = decodePaymentHeader(header);
  if (!p || !isObj(p.accepted)) return { ok: false, invalid: true };
  if (p.accepted.scheme !== undefined && p.accepted.scheme !== "exact") return { ok: false, invalid: false };
  if (!laneMatches(p.accepted, quoteAsPrice(quote))) return { ok: false, invalid: false };

  const pl = isObj(p.payload) ? p.payload : null;
  const base = pl ?? p;

  if (quote.transferMethod === "eip3009") {
    const auth = (isObj(base.authorization) && base.authorization) || (isObj(base.auth) && base.auth) || base;
    if (!isObj(auth) || auth.value === undefined || auth.to === undefined) return { ok: false, invalid: false };
    if (String(auth.value) !== quote.atomic || lc(auth.to) !== lc(quote.payTo)) return { ok: false, invalid: false };
    for (const candidate of [pl?.authorization, pl?.auth, pl, p.authorization, p.auth]) {
      if (candidate === undefined || candidate === null) continue;
      if (!isObj(candidate)) return { ok: false, invalid: false };
      if (Object.prototype.hasOwnProperty.call(candidate, "value") && String(candidate.value) !== quote.atomic) {
        return { ok: false, invalid: false };
      }
      if (Object.prototype.hasOwnProperty.call(candidate, "to") && lc(candidate.to) !== lc(quote.payTo)) {
        return { ok: false, invalid: false };
      }
    }
    return { ok: true, invalid: false };
  }

  // Permit2 (USDT on Base / Arbitrum): inspect permit2Authorization, permit, transferDetails, and authorization aliases.
  const p2Auth = isObj(base.permit2Authorization) ? base.permit2Authorization : isObj(base.permit) ? base.permit : null;
  const p2Permitted = p2Auth && isObj(p2Auth.permitted) ? p2Auth.permitted : null;
  const p2Witness = p2Auth && isObj(p2Auth.witness) ? p2Auth.witness : null;
  const p2Transfer = isObj(base.transferDetails) ? base.transferDetails : null;
  const authFallback = (isObj(base.authorization) && base.authorization) || (isObj(base.auth) && base.auth) || null;

  const amountValues: string[] = [];
  const recipientValues: string[] = [];
  const tokenValues: string[] = [];

  if (p2Permitted) {
    if (p2Permitted.amount !== undefined) amountValues.push(String(p2Permitted.amount));
    if (p2Permitted.token !== undefined) tokenValues.push(String(p2Permitted.token));
  }
  if (p2Transfer) {
    if (p2Transfer.requestedAmount !== undefined) amountValues.push(String(p2Transfer.requestedAmount));
    if (p2Transfer.amount !== undefined) amountValues.push(String(p2Transfer.amount));
    if (p2Transfer.to !== undefined) recipientValues.push(String(p2Transfer.to));
  }
  if (p2Witness && p2Witness.to !== undefined) recipientValues.push(String(p2Witness.to));
  if (p2Auth && p2Auth.to !== undefined) recipientValues.push(String(p2Auth.to));

  for (const candidate of [authFallback, pl, p.authorization, p.auth]) {
    if (candidate === undefined || candidate === null) continue;
    if (!isObj(candidate)) return { ok: false, invalid: false };
    if (candidate.value !== undefined) amountValues.push(String(candidate.value));
    if (candidate.amount !== undefined) amountValues.push(String(candidate.amount));
    if (candidate.to !== undefined) recipientValues.push(String(candidate.to));
    if (candidate.token !== undefined) tokenValues.push(String(candidate.token));
  }

  if (amountValues.length === 0 || recipientValues.length === 0) return { ok: false, invalid: false };
  if (amountValues.some((v) => v !== quote.atomic)) return { ok: false, invalid: false };
  if (recipientValues.some((v) => lc(v) !== lc(quote.payTo))) return { ok: false, invalid: false };
  if (tokenValues.some((v) => lc(v) !== lc(quote.asset))) return { ok: false, invalid: false };
  return { ok: true, invalid: false };
}

export interface TopupGuard {
  tripped: { status: string; message: string } | null;
  paymentSent: boolean;
  fetch: typeof fetch;
}

/**
 * Guarded fetch handed to a top-up payer: reaches only `origin + /v1/topup`, never follows redirects,
 * refuses MPP credentials, strips WWW-Authenticate on 402, refuses dual payment headers, and
 * validates outgoing X-Payment / PAYMENT-SIGNATURE headers against the quoted amount, asset, network, and payTo.
 */
export function guardedTopupFetchFor(
  origin: string,
  quote: TopupQuote,
  baseFetch: typeof fetch = fetch
): TopupGuard {
  const guard: TopupGuard = {
    tripped: null,
    paymentSent: false,
    fetch: async () => {
      throw new Error("uninitialized");
    },
  };
  const trip = (status: string, message: string): never => {
    if (!guard.tripped) guard.tripped = { status, message };
    const err = new Error(message) as Error & { tokenKioskGuard?: boolean };
    err.tokenKioskGuard = true;
    throw err;
  };

  guard.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = new Request(input, init);
    let u: URL | null = null;
    try {
      u = new URL(req.url);
    } catch {
      /* handled below */
    }
    if (!u || u.origin !== origin || u.pathname !== TOPUP_PATH) {
      trip(
        "error",
        `The payer tried to reach ${cleanText(u ? u.origin + u.pathname : req.url, 120)}, not ${origin}${TOPUP_PATH}. Nothing was paid.`
      );
    }
    if (isMppCredential(req.headers)) trip("unsupported_payment", MPP_REFUSED);
    const xp = req.headers.get("x-payment");
    const ps = req.headers.get("payment-signature");
    if (xp !== null && ps !== null) trip("quote_changed", QUOTE_CHANGED);
    const sig = xp !== null ? xp : ps;
    if (sig !== null && !checkSignedTopupPayment(sig, quote).ok) {
      trip("quote_changed", QUOTE_CHANGED);
    }
    if (sig !== null) guard.paymentSent = true;

    const res = await baseFetch(new Request(req, { redirect: "manual" }));
    if (isRedirect(res)) trip("error", redirectMessage(res.status));
    if (res.status === 402) {
      const headers = new Headers(res.headers);
      headers.delete("www-authenticate");
      let ch = decodeTopupChallenge(res.headers.get("payment-required"), null);
      let passBody: BodyInit | null = res.body;
      if (!ch) {
        const bodyRead = await readBytesBounded(res, MAX_BODY_BYTES);
        if (bodyRead.tooLarge || !bodyRead.bytes) return trip("quote_changed", QUOTE_CHANGED);
        let parsedBody: unknown = null;
        if (bodyRead.bytes.byteLength > 0) {
          try {
            parsedBody = JSON.parse(new TextDecoder().decode(bodyRead.bytes));
          } catch {
            parsedBody = null;
          }
        }
        ch = decodeTopupChallenge(null, parsedBody);
        passBody = new Uint8Array(bodyRead.bytes);
      }
      const matched = ch && ch.accepts.some((lane) => laneMatches(lane, quoteAsPrice(quote)));
      if (!matched) trip("quote_changed", QUOTE_CHANGED);
      return new Response(passBody, { status: res.status, statusText: res.statusText, headers });
    }
    return res;
  };

  return guard;
}

export type PaidFetch = (url: string, init: RequestInit) => Promise<Response>;
export type TopupPayer = (fetchImpl: typeof fetch, quote: TopupQuote) => PaidFetch | Promise<PaidFetch>;

export interface TokenKioskOptions {
  origin?: string;
  fetch?: typeof fetch;
  bearerToken?: string;
}

export interface TopupInput {
  amountMicroUsdc?: bigint | string;
  amountUsd?: string;
  network?: "eip155:8453" | "eip155:42161" | "base" | "arbitrum";
  assetSymbol?: TokenKioskAssetSymbol;
}

export interface PayeeCheckOptions {
  enabled?: boolean;
  allowReview?: boolean;
  genesisOrigin?: string;
  genesisFetch?: typeof fetch;
  genesisPayer?: Payer;
  genesisConfirmUsd?: number;
  genesisMaxUsd?: number;
  genesisPaymentSignature?: string;
}

export interface TopupOptions extends TokenKioskOptions {
  payer?: TopupPayer;
  paymentSignature?: string;
  confirmMicroUsdc?: bigint | string;
  confirmUsd?: string;
  maxTopupMicroUsdc?: bigint | string | null;
  checkPayee?: PayeeCheckOptions;
}

export type TopupOutcome =
  | {
      status: "payment_required";
      paid: false;
      origin: string;
      endpoint: string;
      quote: TopupQuote;
      allLanes: TopupQuote[];
      payeeCheck?: CheckOutcome;
      message: string;
    }
  | {
      status: "payee_check_required" | "payee_blocked" | "payee_review";
      paid: false;
      origin: string;
      endpoint: string;
      quote: TopupQuote;
      allLanes: TopupQuote[];
      payeeCheck: CheckOutcome;
      message: string;
    }
  | {
      status: "price_not_confirmed";
      paid: false;
      origin: string;
      endpoint: string;
      quote: TopupQuote;
      allLanes: TopupQuote[];
      confirmedMicroUsdc: bigint | null;
      payeeCheck?: CheckOutcome;
      message: string;
    }
  | {
      status: "price_above_cap";
      paid: false;
      origin: string;
      endpoint: string;
      quote: TopupQuote;
      allLanes: TopupQuote[];
      capMicroUsdc: bigint;
      payeeCheck?: CheckOutcome;
      message: string;
    }
  | {
      status: "invalid_cap" | "quote_changed" | "payment_signature_invalid" | "payment_failed" | "unsupported_payment";
      paid: false;
      origin: string;
      endpoint: string;
      quote?: TopupQuote;
      http_status?: number;
      payeeCheck?: CheckOutcome;
      message: string;
    }
  | {
      status: "topped_up";
      paid: true;
      origin: string;
      endpoint: string;
      creditedMicroUsdc: bigint;
      balanceMicroUsdc: bigint;
      creditedUsdFormatted: string;
      balanceUsdFormatted: string;
      quote: TopupQuote;
      settlement: Record<string, unknown> | null;
      payeeCheck?: CheckOutcome;
      summary: string;
    }
  | {
      status: "unknown";
      paid: "unknown";
      origin: string;
      endpoint: string;
      quote: TopupQuote;
      http_status?: number;
      message: string;
    }
  | {
      status: "invalid_input" | "error";
      paid: false;
      origin?: string;
      endpoint?: string;
      http_status?: number;
      message: string;
    };

function resolveRequestedMicroUsdc(input: TopupInput): bigint | null {
  if (input.amountMicroUsdc !== undefined) return parseAtomicMicroUsdc(input.amountMicroUsdc);
  if (input.amountUsd !== undefined) return parseUsdToMicroUsdc(input.amountUsd);
  return null;
}

function resolveConfirmedMicroUsdc(options: TopupOptions): { provided: boolean; value: bigint | null } {
  if (options.confirmMicroUsdc !== undefined) {
    return { provided: true, value: parseAtomicMicroUsdc(options.confirmMicroUsdc) };
  }
  if (options.confirmUsd !== undefined) {
    return { provided: true, value: parseUsdToMicroUsdc(options.confirmUsd) };
  }
  return { provided: false, value: null };
}

/**
 * Quote a Token Kiosk x402 top-up without paying. Returns the selected lane, all accepted lanes,
 * and exact micro-USDC amount.
 */
export async function quoteTopup(input: TopupInput, options: TokenKioskOptions = {}): Promise<TopupOutcome> {
  return topupBalance(input, { origin: options.origin, fetch: options.fetch });
}

/**
 * Execute the Token Kiosk two-step x402 top-up flow:
 * 1) Unpaid POST /v1/topup to retrieve the 402 quote.
 * 2) Optional Genesis402 pre-payment check on Token Kiosk's `payTo` address.
 * 3) Enforce `maxTopupMicroUsdc` cap and caller confirmation >= quoted micro-USDC.
 * 4) Pay via guarded fetch (`payer` or caller-signed `paymentSignature`), reporting post-send ambiguity as `paid: "unknown"`.
 */
export async function topupBalance(input: TopupInput, options: TopupOptions = {}): Promise<TopupOutcome> {
  const origin = resolveOrigin(options.origin);
  if (!origin) {
    return { status: "invalid_input", paid: false, message: "origin must be an https URL (or http on localhost)." };
  }
  const amountMicroUsdc = resolveRequestedMicroUsdc(input);
  if (amountMicroUsdc === null || amountMicroUsdc < MIN_TOPUP_MICRO_USDC) {
    return {
      status: "invalid_input",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      message: "Top-up amount must be at least $1.00 (1000000 micro-USDC) with at most 6 decimal places.",
    };
  }

  const baseFetch = options.fetch ?? fetch;
  const requestBody = buildTopupRequestBody(amountMicroUsdc);

  let quoteRes: Response;
  try {
    quoteRes = await baseFetch(origin + TOPUP_PATH, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: requestBody,
    });
  } catch (err) {
    return {
      status: "error",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      message: cleanText(err instanceof Error ? err.message : String(err)),
    };
  }

  if (isRedirect(quoteRes)) {
    return { status: "error", paid: false, origin, endpoint: TOPUP_PATH, message: redirectMessage(quoteRes.status) };
  }
  const quoteRead = await readJsonBounded(quoteRes, MAX_BODY_BYTES);
  if (quoteRead.tooLarge) {
    return { status: "error", paid: false, origin, endpoint: TOPUP_PATH, message: "Token Kiosk response exceeded size limit." };
  }
  if (quoteRes.status !== 402) {
    return {
      status: "error",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      http_status: quoteRes.status,
      message: `Expected HTTP 402 quote from ${TOPUP_PATH}, received ${quoteRes.status}.`,
    };
  }

  const challenge = decodeTopupChallenge(quoteRes.headers.get("payment-required"), quoteRead.json);
  const picked = selectTopupQuote(challenge, {
    network: input.network,
    assetSymbol: input.assetSymbol,
    expectedMicroUsdc: amountMicroUsdc,
  });
  if (!picked) {
    return {
      status: "quote_changed",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      message: "Token Kiosk 402 did not contain a matching USDC/USDT x402 lane for the requested amount.",
    };
  }
  const { quote, allLanes } = picked;

  let payeeCheck: CheckOutcome | undefined;
  if (options.checkPayee?.enabled) {
    const cp = options.checkPayee;
    const chain = quote.network === "eip155:42161" ? "arbitrum" : "base";
    payeeCheck = await runCheck(
      { address: quote.payTo, chain },
      {
        origin: cp.genesisOrigin,
        fetch: cp.genesisFetch,
        payer: cp.genesisPayer,
        confirmUsd: cp.genesisConfirmUsd,
        maxUsd: cp.genesisMaxUsd,
        paymentSignature: cp.genesisPaymentSignature,
      }
    );
    if (payeeCheck.status !== "checked") {
      return {
        status: "payee_check_required",
        paid: false,
        origin,
        endpoint: TOPUP_PATH,
        quote,
        allLanes,
        payeeCheck,
        message: `Pre-payment Genesis402 check on ${quote.payTo} did not complete (${payeeCheck.status}). Nothing has been paid. ${DATA_LINE}`,
      };
    }
    if (payeeCheck.verdict === "block") {
      return {
        status: "payee_blocked",
        paid: false,
        origin,
        endpoint: TOPUP_PATH,
        quote,
        allLanes,
        payeeCheck,
        message: `Pre-payment Genesis402 check returned BLOCK for payee ${quote.payTo}; top-up refused. Nothing has been paid.`,
      };
    }
    if (payeeCheck.verdict === "review" && !cp.allowReview) {
      return {
        status: "payee_review",
        paid: false,
        origin,
        endpoint: TOPUP_PATH,
        quote,
        allLanes,
        payeeCheck,
        message: `Pre-payment Genesis402 check returned REVIEW for payee ${quote.payTo}; set checkPayee.allowReview to continue. Nothing has been paid.`,
      };
    }
  }

  const confirmed = resolveConfirmedMicroUsdc(options);
  const hasSigner = typeof options.payer === "function" || typeof options.paymentSignature === "string";
  if (!confirmed.provided || !hasSigner) {
    return {
      status: "payment_required",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      quote,
      allLanes,
      ...(payeeCheck ? { payeeCheck } : {}),
      message: `Quote from ${origin}${TOPUP_PATH}: ${quote.usdFormatted} (${quote.atomic} atomic ${quote.assetSymbol} on ${quote.networkLabel}, ${quote.transferMethod}) to ${quote.payTo}. Nothing has been paid. ${NO_KEYS}`,
    };
  }

  const cap = effectiveTopupCapMicroUsdc(options.maxTopupMicroUsdc);
  if (cap === null) {
    return {
      status: "invalid_cap",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      quote,
      ...(payeeCheck ? { payeeCheck } : {}),
      message: "Top-up cap must be a positive integer micro-USDC amount; nothing was paid.",
    };
  }
  if (quote.microUsdc > cap) {
    return {
      status: "price_above_cap",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      quote,
      allLanes,
      capMicroUsdc: cap,
      ...(payeeCheck ? { payeeCheck } : {}),
      message: `Quoted top-up ${quote.usdFormatted} exceeds cap ${formatUsdLabel(cap)}; nothing was paid.`,
    };
  }
  if (confirmed.value === null || confirmed.value < quote.microUsdc) {
    return {
      status: "price_not_confirmed",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      quote,
      allLanes,
      confirmedMicroUsdc: confirmed.value,
      ...(payeeCheck ? { payeeCheck } : {}),
      message: `Confirmed amount is below quoted ${quote.usdFormatted} (${quote.atomic} micro-USDC); nothing was paid.`,
    };
  }

  const guard = guardedTopupFetchFor(origin, quote, baseFetch);
  let payRes: Response;
  try {
    if (typeof options.paymentSignature === "string") {
      const sigCheck = checkSignedTopupPayment(options.paymentSignature, quote);
      if (!sigCheck.ok) {
        return {
          status: "payment_signature_invalid",
          paid: false,
          origin,
          endpoint: TOPUP_PATH,
          quote,
          ...(payeeCheck ? { payeeCheck } : {}),
          message: sigCheck.invalid
            ? "Provided X-Payment signature is not valid x402 v2 JSON or canonical base64; nothing was paid."
            : `Provided X-Payment signature does not match quoted amount/payee (${QUOTE_CHANGED}).`,
        };
      }
      payRes = await guard.fetch(origin + TOPUP_PATH, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          "X-Payment": options.paymentSignature,
        },
        body: requestBody,
      });
    } else {
      const paidFetch = await options.payer!(guard.fetch, quote);
      payRes = await paidFetch(origin + TOPUP_PATH, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: requestBody,
      });
    }
  } catch (err) {
    if (guard.paymentSent) {
      return {
        status: "unknown",
        paid: "unknown",
        origin,
        endpoint: TOPUP_PATH,
        quote,
        message: `${MAY_BE_TAKEN} ${cleanText(err instanceof Error ? err.message : String(err))}`,
      };
    }
    if (guard.tripped) {
      const st = guard.tripped.status as "quote_changed" | "unsupported_payment" | "payment_failed";
      return {
        status: st === "quote_changed" || st === "unsupported_payment" ? st : "payment_failed",
        paid: false,
        origin,
        endpoint: TOPUP_PATH,
        quote,
        ...(payeeCheck ? { payeeCheck } : {}),
        message: guard.tripped.message,
      };
    }
    return {
      status: "payment_failed",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      quote,
      ...(payeeCheck ? { payeeCheck } : {}),
      message: cleanText(err instanceof Error ? err.message : String(err)),
    };
  }

  let payRead: { json: unknown; tooLarge?: boolean };
  try {
    payRead = await readJsonBounded(payRes, MAX_BODY_BYTES);
  } catch (err) {
    if (guard.paymentSent) {
      return {
        status: "unknown",
        paid: "unknown",
        origin,
        endpoint: TOPUP_PATH,
        quote,
        http_status: payRes.status,
        message: `${MAY_BE_TAKEN} ${cleanText(err instanceof Error ? err.message : String(err))}`,
      };
    }
    return {
      status: "payment_failed",
      paid: false,
      origin,
      endpoint: TOPUP_PATH,
      quote,
      http_status: payRes.status,
      ...(payeeCheck ? { payeeCheck } : {}),
      message: cleanText(err instanceof Error ? err.message : String(err)),
    };
  }
  if (payRead.tooLarge) {
    return guard.paymentSent
      ? { status: "unknown", paid: "unknown", origin, endpoint: TOPUP_PATH, quote, http_status: payRes.status, message: MAY_BE_TAKEN }
      : { status: "payment_failed", paid: false, origin, endpoint: TOPUP_PATH, quote, http_status: payRes.status, message: "Response exceeded size limit." };
  }

  if (payRes.status === 200 && isObj(payRead.json)) {
    const credited = parseAtomicMicroUsdc(payRead.json.credited_usdc);
    const balance = parseAtomicMicroUsdc(payRead.json.balance_usdc);
    if (credited === null || balance === null) {
      return guard.paymentSent
        ? { status: "unknown", paid: "unknown", origin, endpoint: TOPUP_PATH, quote, http_status: 200, message: MAY_BE_TAKEN }
        : { status: "payment_failed", paid: false, origin, endpoint: TOPUP_PATH, quote, http_status: 200, message: "Malformed top-up response balance." };
    }
    const settlement = settlementOf(payRes);
    const creditedUsdFormatted = formatUsdLabel(credited);
    const balanceUsdFormatted = formatUsdLabel(balance);
    return {
      status: "topped_up",
      paid: true,
      origin,
      endpoint: TOPUP_PATH,
      creditedMicroUsdc: credited,
      balanceMicroUsdc: balance,
      creditedUsdFormatted,
      balanceUsdFormatted,
      quote,
      settlement,
      ...(payeeCheck ? { payeeCheck } : {}),
      summary: `Topped up ${creditedUsdFormatted} (${quote.assetSymbol} on ${quote.networkLabel}) to ${quote.payTo}; balance is ${balanceUsdFormatted}. ${DATA_LINE}`,
    };
  }

  if (guard.paymentSent) {
    return {
      status: "unknown",
      paid: "unknown",
      origin,
      endpoint: TOPUP_PATH,
      quote,
      http_status: payRes.status,
      message: `${MAY_BE_TAKEN} Server returned HTTP ${payRes.status}.`,
    };
  }

  return {
    status: "payment_failed",
    paid: false,
    origin,
    endpoint: TOPUP_PATH,
    quote,
    http_status: payRes.status,
    ...(payeeCheck ? { payeeCheck } : {}),
    message: cleanText((isObj(payRead.json) && payRead.json.message) || `Payment failed with HTTP ${payRes.status}.`),
  };
}

async function getJsonEndpoint(
  path: string,
  options: TokenKioskOptions & { maxBytes?: number; headers?: Record<string, string> } = {}
): Promise<{ ok: true; status: number; data: unknown; headers: Headers } | { ok: false; status?: number; message: string }> {
  const origin = resolveOrigin(options.origin);
  if (!origin) return { ok: false, message: "origin must be an https URL (or http on localhost)." };
  const baseFetch = options.fetch ?? fetch;
  let res: Response;
  try {
    res = await baseFetch(origin + path, {
      method: "GET",
      redirect: "manual",
      headers: { accept: "application/json", ...(options.headers ?? {}) },
    });
  } catch (err) {
    return { ok: false, message: cleanText(err instanceof Error ? err.message : String(err)) };
  }
  if (isRedirect(res)) return { ok: false, status: res.status, message: redirectMessage(res.status) };
  const read = await readJsonBounded(res, options.maxBytes ?? MAX_BODY_BYTES);
  if (read.tooLarge) return { ok: false, status: res.status, message: "Response exceeded size limit." };
  if (res.status < 200 || res.status >= 300) {
    const msg = isObj(read.json) && read.json.message ? cleanText(read.json.message) : `HTTP ${res.status}`;
    return { ok: false, status: res.status, message: msg };
  }
  return { ok: true, status: res.status, data: read.json, headers: res.headers };
}

export async function checkHealth(options: TokenKioskOptions = {}) {
  const res = await getJsonEndpoint(HEALTH_PATH, options);
  if (!res.ok) return res;
  return { ok: true as const, status: isObj(res.data) ? cleanText(res.data.status) : "ok" };
}

export async function listModels(options: TokenKioskOptions & { brand?: string } = {}) {
  const q = options.brand ? `?brand=${encodeURIComponent(options.brand)}` : "";
  const res = await getJsonEndpoint(MODELS_PATH + q, { ...options, maxBytes: MAX_CATALOG_BYTES });
  if (!res.ok) return res;
  const models = isObj(res.data) && Array.isArray(res.data.data) ? res.data.data : [];
  return { ok: true as const, count: models.length, data: models };
}

export async function listPricings(options: TokenKioskOptions = {}) {
  const res = await getJsonEndpoint(PRICINGS_PATH, { ...options, maxBytes: MAX_CATALOG_BYTES });
  if (!res.ok) return res;
  const pricings = isObj(res.data) && Array.isArray(res.data.data) ? res.data.data : [];
  return { ok: true as const, count: pricings.length, data: pricings };
}

export async function getBalance(wallet: string, options: TokenKioskOptions = {}) {
  if (!EVM_RE.test(String(wallet || "").trim())) {
    return { ok: false as const, message: "wallet must be a 0x-prefixed 40-hex EVM address" };
  }
  const w = wallet.trim();
  const res = await getJsonEndpoint(`/v1/balance/${w}`, options);
  if (!res.ok) return res;
  if (!isObj(res.data)) return { ok: false as const, message: "Unexpected balance response." };
  const availableMicroUsdc = parseAtomicMicroUsdc(res.data.available_usdc ?? res.data.available_usd);
  if (availableMicroUsdc === null) {
    return { ok: false as const, message: "Balance response did not contain integer micro-USDC." };
  }
  return {
    ok: true as const,
    wallet: cleanText(res.data.wallet ?? w, 64),
    availableMicroUsdc,
    availableUsdFormatted: formatUsdLabel(availableMicroUsdc),
  };
}

export interface WalletAuthOptions extends TokenKioskOptions {
  siweMessage?: string;
  siweSignature?: string;
}

function walletAuthSuffixAndHeaders(options: WalletAuthOptions): { suffix: string; headers: Record<string, string> } | null {
  if (options.bearerToken) {
    return { suffix: "", headers: { Authorization: `Bearer ${options.bearerToken}` } };
  }
  if (options.siweMessage && options.siweSignature) {
    const qs = new URLSearchParams({ message: options.siweMessage, signature: options.siweSignature }).toString();
    return { suffix: `?${qs}`, headers: {} };
  }
  return null;
}

export async function getUsage(wallet: string, options: WalletAuthOptions = {}) {
  if (!EVM_RE.test(String(wallet || "").trim())) {
    return { ok: false as const, message: "wallet must be a 0x-prefixed 40-hex EVM address" };
  }
  const auth = walletAuthSuffixAndHeaders(options);
  if (!auth) return { ok: false as const, message: "bearerToken or siweMessage + siweSignature is required" };
  return getJsonEndpoint(`/v1/usage/${wallet.trim()}${auth.suffix}`, { ...options, headers: auth.headers });
}

export async function getTopups(wallet: string, options: WalletAuthOptions = {}) {
  if (!EVM_RE.test(String(wallet || "").trim())) {
    return { ok: false as const, message: "wallet must be a 0x-prefixed 40-hex EVM address" };
  }
  const auth = walletAuthSuffixAndHeaders(options);
  if (!auth) return { ok: false as const, message: "bearerToken or siweMessage + siweSignature is required" };
  return getJsonEndpoint(`/v1/topups/${wallet.trim()}${auth.suffix}`, { ...options, headers: auth.headers });
}

export async function getAuthNonce(options: TokenKioskOptions = {}) {
  const res = await getJsonEndpoint(AUTH_NONCE_PATH, options);
  if (!res.ok) return res;
  const nonce = isObj(res.data) && typeof res.data.nonce === "string" ? res.data.nonce : "";
  if (!NONCE_RE.test(nonce)) return { ok: false as const, message: "Server nonce did not match expected alphanumeric format." };
  return { ok: true as const, nonce };
}

export interface BuildSiweInput {
  address: string;
  nonce: string;
  domain?: string;
  chainId?: number;
  statement?: string;
  uri?: string;
  issuedAt?: string;
  expirationTime?: string;
}

/**
 * Construct an EIP-4361 SIWE message for caller-side signing. Never holds or asks for private keys.
 */
export function buildSiweMessage(input: BuildSiweInput): string {
  if (!EVM_RE.test(String(input.address || "").trim())) {
    throw new Error("address must be a 0x-prefixed 40-hex EVM address");
  }
  if (!NONCE_RE.test(String(input.nonce || ""))) {
    throw new Error("nonce must be at least 8 alphanumeric characters");
  }
  const domain = input.domain || DEFAULT_SIWE_DOMAIN;
  const uri = input.uri || `https://${domain}`;
  const chainId = input.chainId ?? DEFAULT_BASE_CHAIN_ID;
  const statement = input.statement || "Sign in to Token Kiosk";
  const issuedAt = input.issuedAt || new Date().toISOString();
  const expirationTime = input.expirationTime || new Date(Date.now() + 10 * 60 * 1000).toISOString();
  return [
    `${domain} wants you to sign in with your Ethereum account:`,
    input.address.trim(),
    "",
    statement,
    "",
    `URI: ${uri}`,
    "Version: 1",
    `Chain ID: ${chainId}`,
    `Nonce: ${input.nonce}`,
    `Issued At: ${issuedAt}`,
    `Expiration Time: ${expirationTime}`,
  ].join("\n");
}

export interface CreateApiKeyInput {
  message: string;
  signature: string;
  label?: string;
  budgetUsd?: number;
  expiresAt?: string;
  redeemCode?: string;
  allowedModels?: string[];
}

export async function createApiKey(input: CreateApiKeyInput, options: TokenKioskOptions = {}) {
  const origin = resolveOrigin(options.origin);
  if (!origin) return { ok: false as const, message: "origin must be an https URL (or http on localhost)." };
  if (!input.message || !input.signature) {
    return { ok: false as const, message: "signed SIWE message and signature are required." };
  }
  const payload: Record<string, unknown> = {
    message: input.message,
    signature: input.signature,
  };
  if (input.label !== undefined) payload.label = input.label;
  if (input.budgetUsd !== undefined) payload.budget_usd = input.budgetUsd;
  if (input.expiresAt !== undefined) payload.expires_at = input.expiresAt;
  if (input.redeemCode !== undefined) payload.redeem_code = input.redeemCode;
  if (input.allowedModels !== undefined) payload.allowed_models = input.allowedModels;

  const baseFetch = options.fetch ?? fetch;
  let res: Response;
  try {
    res = await baseFetch(origin + AUTH_KEYS_PATH, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(payload),
    });
  } catch (err) {
    return { ok: false as const, message: cleanText(err instanceof Error ? err.message : String(err)) };
  }
  if (isRedirect(res)) return { ok: false as const, status: res.status, message: redirectMessage(res.status) };
  const read = await readJsonBounded(res, MAX_BODY_BYTES);
  if (read.tooLarge) return { ok: false as const, status: res.status, message: "Response exceeded size limit." };
  if ((res.status === 200 || res.status === 201) && isObj(read.json)) {
    return { ok: true as const, status: res.status, data: read.json };
  }
  const msg = isObj(read.json) && read.json.message ? cleanText(read.json.message) : `HTTP ${res.status}`;
  return { ok: false as const, status: res.status, error: isObj(read.json) ? read.json.error : undefined, message: msg };
}

export interface ChatCompletionMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
}

export interface ChatCompletionRequest {
  model: string;
  messages: ChatCompletionMessage[];
  max_tokens?: number;
  temperature?: number;
  [extra: string]: unknown;
}

export interface TokenKioskRoutingHeaders {
  requestId?: string;
  routedModel?: string;
  routerTier?: string;
  routerLatencyMs?: string;
}

function routingHeadersOf(headers: Headers): TokenKioskRoutingHeaders {
  const out: TokenKioskRoutingHeaders = {};
  const reqId = headers.get("x-request-id");
  const routed = headers.get("x-token-kiosk-routed-model");
  const tier = headers.get("x-token-kiosk-router-tier");
  const latency = headers.get("x-token-kiosk-router-latency-ms");
  if (reqId) out.requestId = cleanText(reqId, 128);
  if (routed) out.routedModel = cleanText(routed, 128);
  if (tier) out.routerTier = cleanText(tier, 64);
  if (latency) out.routerLatencyMs = cleanText(latency, 32);
  return out;
}

export type ChatCompletionOutcome =
  | {
      status: "ok";
      http_status: number;
      data: Record<string, unknown>;
      routing: TokenKioskRoutingHeaders;
    }
  | {
      status: "insufficient_balance";
      http_status: 402;
      topupEndpoint: string;
      routing: TokenKioskRoutingHeaders;
      message: string;
    }
  | {
      status: "rate_limited" | "unauthorized" | "error";
      http_status?: number;
      errorCode?: string;
      routing?: TokenKioskRoutingHeaders;
      message: string;
    };

export async function chatCompletion(
  request: ChatCompletionRequest,
  options: TokenKioskOptions = {}
): Promise<ChatCompletionOutcome> {
  const origin = resolveOrigin(options.origin);
  if (!origin) return { status: "error", message: "origin must be an https URL (or http on localhost)." };
  if (!options.bearerToken) return { status: "unauthorized", message: "bearerToken is required for inference." };
  if (!request.model || !Array.isArray(request.messages) || request.messages.length === 0) {
    return { status: "error", message: "model and messages are required." };
  }
  if (request.stream === true) {
    return {
      status: "error",
      message: "Streaming (stream: true) is not supported by chatCompletion; omit stream or set stream: false.",
    };
  }
  const baseFetch = options.fetch ?? fetch;
  let res: Response;
  try {
    res = await baseFetch(origin + CHAT_COMPLETIONS_PATH, {
      method: "POST",
      redirect: "manual",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        Authorization: `Bearer ${options.bearerToken}`,
      },
      body: JSON.stringify(request),
    });
  } catch (err) {
    return { status: "error", message: cleanText(err instanceof Error ? err.message : String(err)) };
  }

  if (isRedirect(res)) return { status: "error", http_status: res.status, message: redirectMessage(res.status) };
  const routing = routingHeadersOf(res.headers);
  const read = await readJsonBounded(res, MAX_BODY_BYTES);
  if (read.tooLarge) return { status: "error", http_status: res.status, routing, message: "Response exceeded size limit." };

  if (res.status === 200 && isObj(read.json)) {
    return { status: "ok", http_status: 200, data: read.json, routing };
  }
  const errCode = isObj(read.json) && typeof read.json.error === "string" ? cleanText(read.json.error, 64) : undefined;
  const errMsg = isObj(read.json) && read.json.message ? cleanText(read.json.message) : `HTTP ${res.status}`;
  if (res.status === 402) {
    return { status: "insufficient_balance", http_status: 402, topupEndpoint: origin + TOPUP_PATH, routing, message: errMsg };
  }
  if (res.status === 429) {
    return { status: "rate_limited", http_status: 429, errorCode: errCode, routing, message: errMsg };
  }
  if (res.status === 401) {
    return { status: "unauthorized", http_status: 401, errorCode: errCode, routing, message: errMsg };
  }
  return { status: "error", http_status: res.status, errorCode: errCode, routing, message: errMsg };
}

export function createTokenKioskAdapter(defaults: TokenKioskOptions = {}) {
  const merge = <T extends TokenKioskOptions>(opts?: T): TokenKioskOptions & T =>
    ({ ...defaults, ...(opts ?? {}) }) as TokenKioskOptions & T;
  return {
    checkHealth: (opts?: TokenKioskOptions) => checkHealth(merge(opts)),
    listModels: (opts?: TokenKioskOptions & { brand?: string }) => listModels(merge(opts)),
    listPricings: (opts?: TokenKioskOptions) => listPricings(merge(opts)),
    getBalance: (wallet: string, opts?: TokenKioskOptions) => getBalance(wallet, merge(opts)),
    getUsage: (wallet: string, opts?: WalletAuthOptions) => getUsage(wallet, merge(opts)),
    getTopups: (wallet: string, opts?: WalletAuthOptions) => getTopups(wallet, merge(opts)),
    getAuthNonce: (opts?: TokenKioskOptions) => getAuthNonce(merge(opts)),
    buildSiweMessage,
    createApiKey: (input: CreateApiKeyInput, opts?: TokenKioskOptions) => createApiKey(input, merge(opts)),
    quoteTopup: (input: TopupInput, opts?: TokenKioskOptions) => quoteTopup(input, merge(opts)),
    topupBalance: (input: TopupInput, opts?: TopupOptions) => topupBalance(input, merge(opts)),
    chatCompletion: (req: ChatCompletionRequest, opts?: TokenKioskOptions) => chatCompletion(req, merge(opts)),
  };
}
