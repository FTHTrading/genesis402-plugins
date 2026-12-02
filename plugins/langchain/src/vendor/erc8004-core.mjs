import { DISCLAIMER } from "./check-core.mjs";
import { createPayReceipt } from "./receipt-core.mjs";

export const ERC8004_STATUSES = Object.freeze([
"matched",
"unregistered",
"mismatch",
"unknown",
]);

export const ERC8004_REASON_CODES = Object.freeze([
"ERC8004_OWNER_MATCHED",
"ERC8004_UNREGISTERED",
"ERC8004_CONTROLLER_MISMATCH",
"ERC8004_INVALID_INPUT",
"ERC8004_LOOKUP_ERROR",
]);

export const SUPPORTED_CHAINS = Object.freeze({
base: Object.freeze({
key: "base",
family: "evm",
chainId: 8453,
network: "eip155:8453",
caip2: "eip155:8453",
defaultAsset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
}),
polygon: Object.freeze({
key: "polygon",
family: "evm",
chainId: 137,
network: "eip155:137",
caip2: "eip155:137",
defaultAsset: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359",
}),
solana: Object.freeze({
key: "solana",
family: "svm",
chainId: "solana:mainnet",
network: "solana:mainnet",
caip2: "solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
defaultAsset: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
}),
stellar: Object.freeze({
key: "stellar",
family: "stellar",
chainId: "stellar:testnet",
network: "stellar:testnet",
caip2: "stellar:testnet",
defaultAsset: "CDWAJIUNSSVZFLN5FIJ3IHFHABILGEVGNYPYQMQLHFLET7JVJPXLPTHD",
}),
xrpl: Object.freeze({
key: "xrpl",
family: "xrpl",
chainId: "xrpl:mainnet",
network: "xrpl:mainnet",
caip2: "xrpl:0",
defaultAsset: "USD",
}),
});

const CHAIN_ALIASES = new Map([
["base", "base"],
["8453", "base"],
["eip155:8453", "base"],
["polygon", "polygon"],
["matic", "polygon"],
["137", "polygon"],
["eip155:137", "polygon"],
["solana", "solana"],
["sol", "solana"],
["solana:mainnet", "solana"],
["solana:devnet", "solana"],
["stellar", "stellar"],
["xlm", "stellar"],
["stellar:testnet", "stellar"],
["stellar:pubnet", "stellar"],
["xrpl", "xrpl"],
["xrp", "xrpl"],
["xrpl:mainnet", "xrpl"],
["xrpl:testnet", "xrpl"],
]);

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const AGENT_ID_RE = /^[0-9]{1,78}$/;
const ATOMIC_INT_RE = /^(0|[1-9][0-9]{0,77})$/;

export function resolveChainProfile(chainInput = "base") {
const raw = typeof chainInput === "number"
? String(chainInput)
: typeof chainInput === "string"
  ? chainInput.trim().toLowerCase()
  : "";
const canonicalKey = CHAIN_ALIASES.get(raw);
if (!canonicalKey) return null;
const profile = SUPPORTED_CHAINS[canonicalKey];
if (raw === "stellar:pubnet") {
return { ...profile, chainId: "stellar:pubnet", network: "stellar:pubnet", caip2: "stellar:pubnet" };
}
if (raw === "solana:devnet") {
return { ...profile, chainId: "solana:devnet", network: "solana:devnet", caip2: "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1" };
}
if (raw === "xrpl:testnet") {
return { ...profile, chainId: "xrpl:testnet", network: "xrpl:testnet", caip2: "xrpl:1" };
}
return profile;
}

export function sanitizeText(value, maxLength = 300) {
if (typeof value !== "string") return "";
const cleaned = value
.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
.replace(/\s+/g, " ")
.trim();
if (!maxLength || maxLength <= 0) return "";
return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

export function normalizeAddress(value, chainKey = "base") {
if (typeof value !== "string") return null;
const trimmed = value.trim();
if (!trimmed) return null;
if (chainKey === "base" || chainKey === "polygon") {
if (!EVM_ADDRESS_RE.test(trimmed)) return null;
return trimmed.toLowerCase();
}
if (trimmed.length < 24 || trimmed.length > 128 || /\s/.test(trimmed)) return null;
return trimmed;
}

export function normalizeAgentId(value) {
if (value === undefined || value === null || value === "") return null;
const str = typeof value === "bigint" || typeof value === "number"
? String(value)
: typeof value === "string"
  ? value.trim()
  : "";
if (!AGENT_ID_RE.test(str)) return null;
const stripped = str.replace(/^0+(?=\d)/, "");
return stripped || "0";
}

function normalizeAtomicFee(value) {
if (value === undefined || value === null || value === "") return "0";
if (typeof value === "bigint") return value >= 0n ? value.toString() : null;
if (typeof value === "number") {
if (!Number.isSafeInteger(value) || value < 0) return null;
return String(value);
}
if (typeof value === "string") {
const trimmed = value.trim();
if (!ATOMIC_INT_RE.test(trimmed)) return null;
return trimmed.replace(/^0+(?=\d)/, "") || "0";
}
return null;
}

function buildLookupUrl(baseEndpoint, { address, agentId, chainId, chain }) {
const url = new URL(baseEndpoint);
if (address) url.searchParams.set("address", address);
if (agentId) url.searchParams.set("agentId", agentId);
if (chain) url.searchParams.set("chain", chain);
if (chainId !== undefined && chainId !== null && String(chainId).trim() !== "") {
url.searchParams.set("chainId", String(chainId).trim());
}
return url.toString();
}

function extractRegistryRecord(payload) {
if (!payload || typeof payload !== "object") return null;
if (payload.record && typeof payload.record === "object") return payload.record;
if (payload.agent && typeof payload.agent === "object") return payload.agent;
if (payload.data && typeof payload.data === "object") return payload.data;
return payload;
}

export async function checkAgentIdentity8004(options = {}) {
const {
address,
agentId,
chain = "base",
chainId,
endpoint,
fetcher = globalThis.fetch,
maxSummaryLength = 300,
} = options;

const chainProfile = resolveChainProfile(chainId ?? chain);
const chainKey = chainProfile?.key ?? "base";
const resolvedChainId = chainProfile?.chainId ?? chainId ?? 8453;

const normalizedAddress = normalizeAddress(address, chainKey);
const hasExplicitAgentId = agentId !== undefined && agentId !== null && String(agentId).trim() !== "";
const normalizedAgentId = normalizeAgentId(agentId);

if (!normalizedAddress || (hasExplicitAgentId && !normalizedAgentId)) {
return {
  ok: false,
  status: "unknown",
  chain: chainKey,
  chainId: resolvedChainId,
  address: typeof address === "string" ? sanitizeText(address, 128) || null : null,
  agentId: normalizedAgentId,
  ownerAddress: null,
  matchesAddress: false,
  reasonCodes: ["ERC8004_INVALID_INPUT"],
  summary: sanitizeText("Invalid ERC-8004 address or agentId input.", maxSummaryLength),
  disclaimer: DISCLAIMER,
};
}

if (typeof endpoint !== "string" || endpoint.trim() === "") {
return {
  ok: false,
  status: "unknown",
  chain: chainKey,
  chainId: resolvedChainId,
  address: normalizedAddress,
  agentId: normalizedAgentId,
  ownerAddress: null,
  matchesAddress: false,
  reasonCodes: ["ERC8004_LOOKUP_ERROR"],
  summary: sanitizeText("ERC-8004 registry endpoint is not configured.", maxSummaryLength),
  disclaimer: DISCLAIMER,
};
}

if (typeof fetcher !== "function") {
return {
  ok: false,
  status: "unknown",
  chain: chainKey,
  chainId: resolvedChainId,
  address: normalizedAddress,
  agentId: normalizedAgentId,
  ownerAddress: null,
  matchesAddress: false,
  reasonCodes: ["ERC8004_LOOKUP_ERROR"],
  summary: sanitizeText("No HTTP fetcher available for ERC-8004 lookup.", maxSummaryLength),
  disclaimer: DISCLAIMER,
};
}

let parsedEndpoint;
try {
parsedEndpoint = new URL(endpoint);
} catch {
return {
  ok: false,
  status: "unknown",
  chain: chainKey,
  chainId: resolvedChainId,
  address: normalizedAddress,
  agentId: normalizedAgentId,
  ownerAddress: null,
  matchesAddress: false,
  reasonCodes: ["ERC8004_INVALID_INPUT"],
  summary: sanitizeText("Malformed ERC-8004 registry endpoint URL.", maxSummaryLength),
  disclaimer: DISCLAIMER,
};
}

if (parsedEndpoint.protocol !== "http:" && parsedEndpoint.protocol !== "https:") {
return {
  ok: false,
  status: "unknown",
  chain: chainKey,
  chainId: resolvedChainId,
  address: normalizedAddress,
  agentId: normalizedAgentId,
  ownerAddress: null,
  matchesAddress: false,
  reasonCodes: ["ERC8004_INVALID_INPUT"],
  summary: sanitizeText("Unsupported ERC-8004 registry URL protocol.", maxSummaryLength),
  disclaimer: DISCLAIMER,
};
}

try {
const requestUrl = buildLookupUrl(parsedEndpoint.toString(), {
  address: normalizedAddress,
  agentId: normalizedAgentId,
  chainId: resolvedChainId,
  chain: chainKey,
});

const response = await fetcher(requestUrl, {
  method: "GET",
  headers: { Accept: "application/json" },
});

if (response.status === 404) {
  return {
    ok: true,
    status: "unregistered",
    chain: chainKey,
    chainId: resolvedChainId,
    address: normalizedAddress,
    agentId: normalizedAgentId,
    ownerAddress: null,
    matchesAddress: false,
    reasonCodes: ["ERC8004_UNREGISTERED"],
    summary: sanitizeText(
      `No ERC-8004 record found on ${chainKey} for ${normalizedAddress}.`,
      maxSummaryLength,
    ),
    disclaimer: DISCLAIMER,
  };
}

if (!response.ok) {
  return {
    ok: false,
    status: "unknown",
    chain: chainKey,
    chainId: resolvedChainId,
    address: normalizedAddress,
    agentId: normalizedAgentId,
    ownerAddress: null,
    matchesAddress: false,
    reasonCodes: ["ERC8004_LOOKUP_ERROR"],
    summary: sanitizeText(
      `ERC-8004 registry lookup returned HTTP ${response.status}.`,
      maxSummaryLength,
    ),
    disclaimer: DISCLAIMER,
  };
}

const rawJson = await response.json();
const record = extractRegistryRecord(rawJson);
const resolvedAgentId = normalizeAgentId(
  record?.agentId ?? record?.agent_id ?? record?.id ?? normalizedAgentId,
);
const ownerAddress = normalizeAddress(
  record?.ownerAddress ?? record?.owner ?? record?.controller ?? record?.address,
  chainKey,
);
const registeredFlag = record?.registered;

if (registeredFlag === false || (!resolvedAgentId && !ownerAddress)) {
  return {
    ok: true,
    status: "unregistered",
    chain: chainKey,
    chainId: resolvedChainId,
    address: normalizedAddress,
    agentId: resolvedAgentId,
    ownerAddress: null,
    matchesAddress: false,
    reasonCodes: ["ERC8004_UNREGISTERED"],
    summary: sanitizeText(
      `No ERC-8004 record found on ${chainKey} for ${normalizedAddress}.`,
      maxSummaryLength,
    ),
    disclaimer: DISCLAIMER,
  };
}

const matchesAddress = Boolean(
  ownerAddress &&
  (chainKey === "base" || chainKey === "polygon"
    ? ownerAddress.toLowerCase() === normalizedAddress.toLowerCase()
    : ownerAddress === normalizedAddress),
);
const label = sanitizeText(record?.label ?? record?.name ?? "", 80);

if (!matchesAddress) {
  return {
    ok: true,
    status: "mismatch",
    chain: chainKey,
    chainId: resolvedChainId,
    address: normalizedAddress,
    agentId: resolvedAgentId,
    ownerAddress,
    matchesAddress: false,
    reasonCodes: ["ERC8004_CONTROLLER_MISMATCH"],
    summary: sanitizeText(
      `ERC-8004 owner ${ownerAddress ?? "unknown"} does not match ${normalizedAddress} on ${chainKey}${resolvedAgentId ? ` (agent #${resolvedAgentId})` : ""}.`,
      maxSummaryLength,
    ),
    disclaimer: DISCLAIMER,
  };
}

return {
  ok: true,
  status: "matched",
  chain: chainKey,
  chainId: resolvedChainId,
  address: normalizedAddress,
  agentId: resolvedAgentId,
  ownerAddress,
  matchesAddress: true,
  reasonCodes: ["ERC8004_OWNER_MATCHED"],
  summary: sanitizeText(
    `Matched ERC-8004 record${resolvedAgentId ? ` #${resolvedAgentId}` : ""} on ${chainKey} for ${normalizedAddress}${label ? ` (${label})` : ""}.`,
    maxSummaryLength,
  ),
  disclaimer: DISCLAIMER,
};
} catch (err) {
const reason = sanitizeText(err?.message || "lookup failed", 120);
return {
  ok: false,
  status: "unknown",
  chain: chainKey,
  chainId: resolvedChainId,
  address: normalizedAddress,
  agentId: normalizedAgentId,
  ownerAddress: null,
  matchesAddress: false,
  reasonCodes: ["ERC8004_LOOKUP_ERROR"],
  summary: sanitizeText(`ERC-8004 lookup error: ${reason}.`, maxSummaryLength),
  disclaimer: DISCLAIMER,
};
}
}

export async function mintAgent8004OneClick(options = {}) {
const {
ownerAddress,
chain = "base",
label = "",
uri = "",
mintFeeAtomic = "0",
maxFeeAtomic,
mintExecutor,
} = options;

const profile = resolveChainProfile(chain);
if (!profile) {
return { ok: false, error: "unsupported_chain", intent: null, receipt: null };
}

const normalizedOwner = normalizeAddress(ownerAddress, profile.key);
const normalizedFee = normalizeAtomicFee(mintFeeAtomic);
const cleanLabel = sanitizeText(label, 80);
const cleanUri = sanitizeText(uri, 240);

if (!normalizedOwner || normalizedFee === null) {
return { ok: false, error: "invalid_mint_input", intent: null, receipt: null };
}

if (maxFeeAtomic !== undefined && maxFeeAtomic !== null) {
const maxFee = normalizeAtomicFee(maxFeeAtomic);
if (maxFee === null || BigInt(normalizedFee) > BigInt(maxFee)) {
  return { ok: false, error: "mint_fee_exceeds_cap", intent: null, receipt: null };
}
}

const intent = {
action: "erc8004:mint-one-click",
chain: profile.key,
chainId: profile.chainId,
network: profile.network,
ownerAddress: normalizedOwner,
label: cleanLabel || undefined,
uri: cleanUri || undefined,
mintFeeAtomic: normalizedFee,
};

if (typeof mintExecutor !== "function") {
return { ok: true, error: null, intent, receipt: null, submitted: false };
}

const execRes = await mintExecutor(intent);
if (!execRes || execRes.ok !== true) {
return {
  ok: false,
  error: sanitizeText(execRes?.error || "mint_execution_failed", 120),
  intent,
  receipt: null,
  submitted: true,
};
}

const receiptOutcome = createPayReceipt({
network: profile.network,
asset: profile.defaultAsset,
payer: normalizedOwner,
payTo: sanitizeText(execRes.registryAddress || normalizedOwner, 128),
amount: normalizedFee,
txHash: execRes.txHash,
nonce: execRes.agentId ? `erc8004-agent-${execRes.agentId}` : undefined,
});

return {
ok: true,
error: null,
submitted: true,
agentId: normalizeAgentId(execRes.agentId),
txHash: sanitizeText(execRes.txHash || "", 128) || undefined,
intent,
receipt: receiptOutcome.ok ? receiptOutcome.receipt : null,
};
}

export function combineAddressAndIdentityCheck({
addressResult,
identityResult,
requireMatchedIdentity = false,
maxSummaryLength = 300,
}) {
const verdict = addressResult?.verdict;
const idStatus = identityResult?.status ?? "unknown";

if (verdict === "block") {
return {
  decision: "block",
  allowPayment: false,
  addressVerdict: verdict,
  identityStatus: idStatus,
  reasonCodes: Array.isArray(addressResult?.reasonCodes) ? addressResult.reasonCodes : [],
  summary: sanitizeText(
    `Blocked by x402 address check (${(addressResult?.reasonCodes || []).join(", ") || "block"}).`,
    maxSummaryLength,
  ),
  disclaimer: DISCLAIMER,
};
}

const identityIssue =
idStatus === "mismatch" ||
(requireMatchedIdentity && idStatus !== "matched");

if (verdict === "review" || identityIssue) {
const codes = [
  ...(Array.isArray(addressResult?.reasonCodes) ? addressResult.reasonCodes : []),
  ...(Array.isArray(identityResult?.reasonCodes) ? identityResult.reasonCodes : []),
];
return {
  decision: "review",
  allowPayment: false,
  addressVerdict: verdict ?? "unknown",
  identityStatus: idStatus,
  reasonCodes: codes,
  summary: sanitizeText(
    `Review required before payment: address=${verdict ?? "unknown"}, identity=${idStatus}.`,
    maxSummaryLength,
  ),
  disclaimer: DISCLAIMER,
};
}

return {
decision: "pass",
allowPayment: verdict === "pass",
addressVerdict: verdict ?? "unknown",
identityStatus: idStatus,
reasonCodes: Array.isArray(identityResult?.reasonCodes) ? identityResult.reasonCodes : [],
summary: sanitizeText(
  `Pre-payment check passed (address=pass, identity=${idStatus}).`,
  maxSummaryLength,
),
disclaimer: DISCLAIMER,
};
}
