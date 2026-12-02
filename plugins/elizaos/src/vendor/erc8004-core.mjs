import { DISCLAIMER } from "./check-core.mjs";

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

const EVM_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const AGENT_ID_RE = /^[0-9]{1,78}$/;

export function sanitizeText(value, maxLength = 300) {
if (typeof value !== "string") return "";
const cleaned = value
.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
.replace(/\s+/g, " ")
.trim();
if (!maxLength || maxLength <= 0) return "";
return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

export function normalizeAddress(value) {
if (typeof value !== "string") return null;
const trimmed = value.trim();
if (!EVM_ADDRESS_RE.test(trimmed)) return null;
return trimmed.toLowerCase();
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

function buildLookupUrl(baseEndpoint, { address, agentId, chainId }) {
const url = new URL(baseEndpoint);
if (address) url.searchParams.set("address", address);
if (agentId) url.searchParams.set("agentId", agentId);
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
chainId = 8453,
endpoint,
fetcher = globalThis.fetch,
maxSummaryLength = 300,
} = options;

const normalizedAddress = normalizeAddress(address);
const hasExplicitAgentId = agentId !== undefined && agentId !== null && String(agentId).trim() !== "";
const normalizedAgentId = normalizeAgentId(agentId);

if (!normalizedAddress || (hasExplicitAgentId && !normalizedAgentId)) {
return {
  ok: false,
  status: "unknown",
  address: typeof address === "string" ? sanitizeText(address, 64) || null : null,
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
  chainId,
});

const response = await fetcher(requestUrl, {
  method: "GET",
  headers: { Accept: "application/json" },
});

if (response.status === 404) {
  return {
    ok: true,
    status: "unregistered",
    address: normalizedAddress,
    agentId: normalizedAgentId,
    ownerAddress: null,
    matchesAddress: false,
    reasonCodes: ["ERC8004_UNREGISTERED"],
    summary: sanitizeText(
      `No ERC-8004 identity found for ${normalizedAddress}.`,
      maxSummaryLength,
    ),
    disclaimer: DISCLAIMER,
  };
}

if (!response.ok) {
  return {
    ok: false,
    status: "unknown",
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
);
const registeredFlag = record?.registered;

if (registeredFlag === false || (!resolvedAgentId && !ownerAddress)) {
  return {
    ok: true,
    status: "unregistered",
    address: normalizedAddress,
    agentId: resolvedAgentId,
    ownerAddress: null,
    matchesAddress: false,
    reasonCodes: ["ERC8004_UNREGISTERED"],
    summary: sanitizeText(
      `No ERC-8004 identity found for ${normalizedAddress}.`,
      maxSummaryLength,
    ),
    disclaimer: DISCLAIMER,
  };
}

const matchesAddress = Boolean(ownerAddress && ownerAddress === normalizedAddress);
const label = sanitizeText(
  record?.label ?? record?.name ?? "",
  80,
);

if (!matchesAddress) {
  return {
    ok: true,
    status: "mismatch",
    address: normalizedAddress,
    agentId: resolvedAgentId,
    ownerAddress,
    matchesAddress: false,
    reasonCodes: ["ERC8004_CONTROLLER_MISMATCH"],
    summary: sanitizeText(
      `ERC-8004 owner ${ownerAddress ?? "unknown"} does not match ${normalizedAddress}${resolvedAgentId ? ` (agent #${resolvedAgentId})` : ""}.`,
      maxSummaryLength,
    ),
    disclaimer: DISCLAIMER,
  };
}

return {
  ok: true,
  status: "matched",
  address: normalizedAddress,
  agentId: resolvedAgentId,
  ownerAddress,
  matchesAddress: true,
  reasonCodes: ["ERC8004_OWNER_MATCHED"],
  summary: sanitizeText(
    `Matched ERC-8004 record${resolvedAgentId ? ` #${resolvedAgentId}` : ""} for ${normalizedAddress}${label ? ` (${label})` : ""}.`,
    maxSummaryLength,
  ),
  disclaimer: DISCLAIMER,
};
} catch (err) {
const reason = sanitizeText(err?.message || "lookup failed", 120);
return {
  ok: false,
  status: "unknown",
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
