import type { PayReceipt } from "./receipt-core.mjs";

export type Erc8004Status = "matched" | "unregistered" | "mismatch" | "unknown";
export type SupportedChainKey = "base" | "polygon" | "solana" | "stellar" | "xrpl";

export type Erc8004ReasonCode =
| "ERC8004_OWNER_MATCHED"
| "ERC8004_UNREGISTERED"
| "ERC8004_CONTROLLER_MISMATCH"
| "ERC8004_INVALID_INPUT"
| "ERC8004_LOOKUP_ERROR";

export interface ChainProfile {
key: SupportedChainKey;
family: "evm" | "svm" | "stellar" | "xrpl";
chainId: number | string;
network: string;
caip2: string;
defaultAsset: string;
}

export declare const ERC8004_STATUSES: readonly Erc8004Status[];
export declare const ERC8004_REASON_CODES: readonly Erc8004ReasonCode[];
export declare const SUPPORTED_CHAINS: Readonly<Record<SupportedChainKey, ChainProfile>>;

export interface Erc8004CheckOptions {
address: string;
agentId?: string | number | bigint | null;
chain?: string | number;
chainId?: string | number;
endpoint?: string;
fetcher?: typeof fetch;
maxSummaryLength?: number;
}

export interface Erc8004CheckResult {
ok: boolean;
status: Erc8004Status;
chain: string;
chainId: number | string;
address: string | null;
agentId: string | null;
ownerAddress: string | null;
matchesAddress: boolean;
reasonCodes: Erc8004ReasonCode[];
summary: string;
disclaimer: string;
}

export interface OneClickMintIntent {
action: "erc8004:mint-one-click";
chain: SupportedChainKey;
chainId: number | string;
network: string;
ownerAddress: string;
label?: string;
uri?: string;
mintFeeAtomic: string;
}

export interface OneClickMintExecutorResult {
ok: boolean;
agentId?: string | number | bigint;
txHash?: string;
registryAddress?: string;
error?: string;
}

export interface OneClickMintOptions {
ownerAddress: string;
chain?: string | number;
label?: string;
uri?: string;
mintFeeAtomic?: string | number | bigint;
maxFeeAtomic?: string | number | bigint;
mintExecutor?: (intent: OneClickMintIntent) => Promise<OneClickMintExecutorResult>;
}

export interface OneClickMintResult {
ok: boolean;
error: string | null;
submitted?: boolean;
agentId?: string | null;
txHash?: string;
intent: OneClickMintIntent | null;
receipt: PayReceipt | null;
}

export interface AddressGateInput {
verdict?: string;
reasonCodes?: string[];
}

export interface CombineGateOptions {
addressResult?: AddressGateInput | null;
identityResult?: Partial<Erc8004CheckResult> | null;
requireMatchedIdentity?: boolean;
maxSummaryLength?: number;
}

export interface CombinedGateResult {
decision: "pass" | "review" | "block";
allowPayment: boolean;
addressVerdict: string;
identityStatus: Erc8004Status;
reasonCodes: string[];
summary: string;
disclaimer: string;
}

export function resolveChainProfile(chainInput?: string | number): ChainProfile | null;
export function sanitizeText(value: unknown, maxLength?: number): string;
export function normalizeAddress(value: unknown, chainKey?: string): string | null;
export function normalizeAgentId(value: unknown): string | null;
export function checkAgentIdentity8004(options?: Erc8004CheckOptions): Promise<Erc8004CheckResult>;
export function mintAgent8004OneClick(options?: OneClickMintOptions): Promise<OneClickMintResult>;
export function combineAddressAndIdentityCheck(options: CombineGateOptions): CombinedGateResult;
