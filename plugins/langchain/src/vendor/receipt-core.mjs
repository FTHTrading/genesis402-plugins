import crypto from "node:crypto";
import { DISCLAIMER } from "./check-core.mjs";

export const RECEIPT_VERSION = "g402-receipt-v1";
const INT_STRING_RE = /^(0|[1-9][0-9]{0,77})$/;
const HEX64_RE = /^[0-9a-fA-F]{64}$/;

export function sanitizeReceiptText(value, maxLength = 300) {
if (typeof value !== "string") return "";
const cleaned = value
.replace(/[\u0000-\u001F\u007F-\u009F]/g, " ")
.replace(/\s+/g, " ")
.trim();
if (!maxLength || maxLength <= 0) return "";
return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
}

export function normalizeAtomicAmount(value) {
if (typeof value === "bigint") {
return value >= 0n ? value.toString() : null;
}
if (typeof value === "number") {
if (!Number.isSafeInteger(value) || value < 0) return null;
return String(value);
}
if (typeof value === "string") {
const trimmed = value.trim();
if (!INT_STRING_RE.test(trimmed)) return null;
const normalized = trimmed.replace(/^0+(?=\d)/, "");
return normalized || "0";
}
return null;
}

export function sumAtomicAmounts(amounts) {
let total = 0n;
for (const amt of amounts) {
const norm = normalizeAtomicAmount(amt);
if (norm === null) return null;
total += BigInt(norm);
}
return total.toString();
}

export function normalizeReceiptItems(rawItems, fallbackPayTo, fallbackAmount, fallbackNonce) {
if (Array.isArray(rawItems) && rawItems.length > 0) {
const normalized = [];
for (let i = 0; i < rawItems.length; i += 1) {
  const item = rawItems[i] ?? {};
  const to = sanitizeReceiptText(item.to ?? fallbackPayTo ?? "", 128);
  const amount = normalizeAtomicAmount(item.amount);
  if (!to || amount === null) return null;
  const id = sanitizeReceiptText(item.id ?? `item-${i + 1}`, 80) || `item-${i + 1}`;
  const nonce = sanitizeReceiptText(item.nonce ?? fallbackNonce ?? "", 128) || undefined;
  const ref = sanitizeReceiptText(item.ref ?? "", 128) || undefined;
  normalized.push({
    id,
    to,
    amount,
    ...(nonce ? { nonce } : {}),
    ...(ref ? { ref } : {}),
  });
}
return normalized;
}

const singleTo = sanitizeReceiptText(fallbackPayTo ?? "", 128);
const singleAmount = normalizeAtomicAmount(fallbackAmount);
if (!singleTo || singleAmount === null) return null;
const nonce = sanitizeReceiptText(fallbackNonce ?? "", 128) || undefined;
return [
{
  id: "item-1",
  to: singleTo,
  amount: singleAmount,
  ...(nonce ? { nonce } : {}),
},
];
}

function canonicalPayload(fields) {
return JSON.stringify({
version: RECEIPT_VERSION,
network: fields.network,
asset: fields.asset,
payer: fields.payer,
payTo: fields.payTo,
totalAmount: fields.totalAmount,
items: fields.items,
txHash: fields.txHash ?? null,
nonce: fields.nonce ?? null,
issuedAt: fields.issuedAt,
});
}

export function computeReceiptHash(fields) {
const payload = canonicalPayload(fields);
return crypto.createHash("sha256").update(payload).digest("hex");
}

export function createPayReceipt(input = {}) {
const network = sanitizeReceiptText(input.network ?? "", 64);
const asset = sanitizeReceiptText(input.asset ?? "", 128);
const payer = sanitizeReceiptText(input.payer ?? "", 128);
const issuedAt = sanitizeReceiptText(input.issuedAt ?? new Date().toISOString(), 64);
const txHash = sanitizeReceiptText(input.txHash ?? "", 128) || undefined;
const nonce = sanitizeReceiptText(input.nonce ?? "", 128) || undefined;

const items = normalizeReceiptItems(
input.items,
input.payTo,
input.amount ?? input.totalAmount,
nonce,
);
if (!network || !asset || !payer || !issuedAt || !items) {
return { ok: false, error: "invalid_receipt_fields", receipt: null };
}

const summed = sumAtomicAmounts(items.map((it) => it.amount));
if (summed === null) {
return { ok: false, error: "invalid_atomic_amount", receipt: null };
}

const providedTotal =
input.totalAmount !== undefined && input.totalAmount !== null
  ? normalizeAtomicAmount(input.totalAmount)
  : summed;
if (providedTotal === null || providedTotal !== summed) {
return { ok: false, error: "total_amount_mismatch", receipt: null };
}

const payTo = sanitizeReceiptText(input.payTo ?? items[0].to, 128);
if (!payTo) {
return { ok: false, error: "missing_pay_to", receipt: null };
}

const coreFields = {
network,
asset,
payer,
payTo,
totalAmount: summed,
items,
txHash,
nonce,
issuedAt,
};

const receiptHash = computeReceiptHash(coreFields);
const receiptId =
input.receiptId && HEX64_RE.test(String(input.receiptId).trim())
  ? String(input.receiptId).trim().toLowerCase()
  : receiptHash;

return {
ok: true,
error: null,
receipt: {
  version: RECEIPT_VERSION,
  receiptId,
  ...coreFields,
  receiptHash,
  disclaimer: DISCLAIMER,
},
};
}

export function verifyPayReceipt(receipt) {
if (!receipt || typeof receipt !== "object") {
return { valid: false, reason: "missing_receipt" };
}
if (receipt.version !== RECEIPT_VERSION) {
return { valid: false, reason: "unsupported_receipt_version" };
}
if (typeof receipt.receiptHash !== "string" || !HEX64_RE.test(receipt.receiptHash.trim())) {
return { valid: false, reason: "invalid_receipt_hash" };
}
if (typeof receipt.receiptId !== "string" || !HEX64_RE.test(receipt.receiptId.trim())) {
return { valid: false, reason: "invalid_receipt_id" };
}

const items = normalizeReceiptItems(receipt.items, receipt.payTo, receipt.totalAmount, receipt.nonce);
if (!items) {
return { valid: false, reason: "invalid_receipt_items" };
}

const summed = sumAtomicAmounts(items.map((it) => it.amount));
const totalAmount = normalizeAtomicAmount(receipt.totalAmount);
if (summed === null || totalAmount === null || summed !== totalAmount) {
return { valid: false, reason: "total_amount_mismatch" };
}

const coreFields = {
network: sanitizeReceiptText(receipt.network ?? "", 64),
asset: sanitizeReceiptText(receipt.asset ?? "", 128),
payer: sanitizeReceiptText(receipt.payer ?? "", 128),
payTo: sanitizeReceiptText(receipt.payTo ?? "", 128),
totalAmount,
items,
txHash: sanitizeReceiptText(receipt.txHash ?? "", 128) || undefined,
nonce: sanitizeReceiptText(receipt.nonce ?? "", 128) || undefined,
issuedAt: sanitizeReceiptText(receipt.issuedAt ?? "", 64),
};

if (!coreFields.network || !coreFields.asset || !coreFields.payer || !coreFields.payTo || !coreFields.issuedAt) {
return { valid: false, reason: "missing_required_fields" };
}

const expectedHash = computeReceiptHash(coreFields);
if (expectedHash !== receipt.receiptHash.trim().toLowerCase()) {
return { valid: false, reason: "receipt_hash_mismatch" };
}

return { valid: true, reason: null, totalAmount, itemCount: items.length };
}
