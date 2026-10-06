// Declaration-only view of the parts of @coinbase/agentkit this package uses, so `npm run build` (and prepack) works
// without installing the full SDK. Mirrors the upstream interface (github.com/coinbase/agentkit, read 2026-10-06):
// action-providers/actionProvider.ts, action-providers/actionDecorator.ts, network/types.ts, wallet-providers.
// The emitted JavaScript imports the real package. Check against it with `npm run typecheck:real`.
declare module "@coinbase/agentkit" {
  import type { z } from "zod";
  export interface Network { protocolFamily: string; networkId?: string; chainId?: string; }
  export abstract class WalletProvider {
    abstract getAddress(): string;
    abstract getNetwork(): Network;
    abstract getName(): string;
  }
  export abstract class EvmWalletProvider extends WalletProvider {
    abstract toSigner(): { address: `0x${string}`; signTypedData: (args: any) => Promise<`0x${string}`>; [k: string]: unknown };
    abstract readContract(args: { address: `0x${string}`; abi: readonly unknown[]; functionName: string; args?: readonly unknown[] }): Promise<unknown>;
  }
  export interface Action<TActionSchema extends z.ZodSchema = z.ZodSchema> {
    name: string;
    description: string;
    schema: TActionSchema;
    invoke: (args: z.infer<TActionSchema>) => Promise<string>;
  }
  export function CreateAction(params: { name: string; description: string; schema: z.ZodSchema }): (target: object, propertyKey: string, descriptor: PropertyDescriptor) => void;
  export abstract class ActionProvider<TWalletProvider extends WalletProvider = WalletProvider> {
    readonly name: string;
    readonly actionProviders: ActionProvider<TWalletProvider>[];
    constructor(name: string, actionProviders: ActionProvider<TWalletProvider>[]);
    getActions(walletProvider: TWalletProvider): Action[];
    abstract supportsNetwork(network: Network): boolean;
  }
}
