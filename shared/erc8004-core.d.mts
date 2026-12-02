export type Erc8004Status = "matched" | "unregistered" | "mismatch" | "unknown";

export type Erc8004ReasonCode =
| "ERC8004_OWNER_MATCHED"
| "ERC8004_UNREGISTERED"
| "ERC8004_CONTROLLER_MISMATCH"
| "ERC8004_INVALID_INPUT"
| "ERC8004_LOOKUP_ERROR";

export declare const ERC8004_STATUSES: readonly Erc8004Status[];
export declare const ERC8004_REASON_CODES: readonly Erc8004ReasonCode[];

export interface Erc8004CheckOptions {
address: string;
agentId?: string | number | bigint | null;
chainId?: string | number;
endpoint?: string;
fetcher?: typeof fetch;
maxSummaryLength?: number;
}

export interface Erc8004CheckResult {
ok: boolean;
status: Erc8004Status;
address: string | null;
agentId: string | null;
ownerAddress: string | null;
matchesAddress: boolean;
reasonCodes: Erc8004ReasonCode[];
summary: string;
disclaimer: string;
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

export function sanitizeText(value: unknown, maxLength?: number): string;
export function normalizeAddress(value: unknown): string | null;
export function normalizeAgentId(value: unknown): string | null;
export function checkAgentIdentity8004(options?: Erc8004CheckOptions): Promise<Erc8004CheckResult>;
export function combineAddressAndIdentityCheck(options: CombineGateOptions): CombinedGateResult;
