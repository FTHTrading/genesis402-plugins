// Typed stub of the parts of @coinbase/agentkit this provider uses. TEST ONLY.
// @coinbase/agentkit 0.10.4 pulls in viem, Solana, OpenSea, ZeroDev, Privy and more, so tests do not install it.
// This stub reproduces the documented interface from the upstream source, read 2026-10-06:
//   typescript/agentkit/src/action-providers/actionProvider.ts   (Action, ActionProvider.getActions)
//   typescript/agentkit/src/action-providers/actionDecorator.ts  (CreateAction: name prefixing, design:paramtypes check)
//   typescript/agentkit/src/network/types.ts                     (Network)
//   typescript/agentkit/src/wallet-providers (WalletProvider / EvmWalletProvider: getNetwork, toSigner, readContract)
// at https://github.com/coinbase/agentkit (package version 0.11.0 on main; 0.10.4 on npm).
import "reflect-metadata";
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

export const ACTION_DECORATOR_KEY = Symbol("agentkit:action");
interface ActionMetadata { name: string; description: string; schema: z.ZodSchema; invoke: (...args: any[]) => any; walletProvider: boolean; }

export function CreateAction(params: { name: string; description: string; schema: z.ZodSchema }) {
  return (target: object, propertyKey: string, descriptor: PropertyDescriptor) => {
    const prefixedActionName = `${target.constructor.name}_${params.name}`;
    const paramTypes: unknown[] | undefined = Reflect.getMetadata("design:paramtypes", target, propertyKey);
    if (paramTypes == null) throw new Error(`Failed to get parameters for action method ${propertyKey} on class ${target.constructor.name}`);
    if (paramTypes.length > 2) throw new Error(`Action method ${propertyKey} on class ${target.constructor.name} has more than 2 parameters`);
    const isWalletProvider = paramTypes.some((p: any) => p && p.prototype && (p === WalletProvider || p.prototype instanceof WalletProvider));
    const existing: Map<string, ActionMetadata> = Reflect.getMetadata(ACTION_DECORATOR_KEY, target.constructor) || new Map();
    existing.set(propertyKey, { name: prefixedActionName, description: params.description, schema: params.schema, invoke: descriptor.value, walletProvider: isWalletProvider });
    Reflect.defineMetadata(ACTION_DECORATOR_KEY, existing, target.constructor);
  };
}

export abstract class ActionProvider<TWalletProvider extends WalletProvider = WalletProvider> {
  readonly name: string;
  readonly actionProviders: ActionProvider<TWalletProvider>[];
  constructor(name: string, actionProviders: ActionProvider<TWalletProvider>[]) { this.name = name; this.actionProviders = actionProviders; }
  getActions(walletProvider: TWalletProvider): Action[] {
    const actions: Action[] = [];
    for (const provider of [this, ...this.actionProviders]) {
      const map: Map<string, ActionMetadata> | undefined = Reflect.getMetadata(ACTION_DECORATOR_KEY, provider.constructor);
      if (!map) continue;
      for (const m of map.values()) {
        actions.push({ name: m.name, description: m.description, schema: m.schema, invoke: (schemaArgs: unknown) => { const args: unknown[] = []; if (m.walletProvider) args[0] = walletProvider; args.push(schemaArgs); return m.invoke.apply(provider, args); } });
      }
    }
    return actions;
  }
  abstract supportsNetwork(network: Network): boolean;
}
