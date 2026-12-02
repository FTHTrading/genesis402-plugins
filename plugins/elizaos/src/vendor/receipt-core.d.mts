export type ReceiptVersion = "g402-receipt-v1";

export interface PayReceiptItem {
id: string;
to: string;
amount: string;
nonce?: string;
ref?: string;
}

export interface PayReceiptInput {
network: string;
asset: string;
payer: string;
payTo?: string;
amount?: string | number | bigint;
totalAmount?: string | number | bigint;
items?: Array<{
id?: string;
to: string;
amount: string | number | bigint;
nonce?: string;
ref?: string;
}>;
txHash?: string;
nonce?: string;
issuedAt?: string;
receiptId?: string;
}

export interface PayReceipt {
version: ReceiptVersion;
receiptId: string;
network: string;
asset: string;
payer: string;
payTo: string;
totalAmount: string;
items: PayReceiptItem[];
txHash?: string;
nonce?: string;
issuedAt: string;
receiptHash: string;
disclaimer: string;
}

export interface CreatePayReceiptResult {
ok: boolean;
error: string | null;
receipt: PayReceipt | null;
}

export interface VerifyPayReceiptResult {
valid: boolean;
reason: string | null;
totalAmount?: string;
itemCount?: number;
}

export declare const RECEIPT_VERSION: ReceiptVersion;
export function sanitizeReceiptText(value: unknown, maxLength?: number): string;
export function normalizeAtomicAmount(value: unknown): string | null;
export function sumAtomicAmounts(amounts: ReadonlyArray<string | number | bigint>): string | null;
export function createPayReceipt(input?: PayReceiptInput): CreatePayReceiptResult;
export function verifyPayReceipt(receipt: unknown): VerifyPayReceiptResult;
