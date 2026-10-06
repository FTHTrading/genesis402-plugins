import "reflect-metadata";
import type { z } from "zod";
export interface Network {
    protocolFamily: string;
    networkId?: string;
    chainId?: string;
}
export declare abstract class WalletProvider {
    abstract getAddress(): string;
    abstract getNetwork(): Network;
    abstract getName(): string;
}
export declare abstract class EvmWalletProvider extends WalletProvider {
    abstract toSigner(): {
        address: `0x${string}`;
        signTypedData: (args: any) => Promise<`0x${string}`>;
        [k: string]: unknown;
    };
    abstract readContract(args: {
        address: `0x${string}`;
        abi: readonly unknown[];
        functionName: string;
        args?: readonly unknown[];
    }): Promise<unknown>;
}
export interface Action<TActionSchema extends z.ZodSchema = z.ZodSchema> {
    name: string;
    description: string;
    schema: TActionSchema;
    invoke: (args: z.infer<TActionSchema>) => Promise<string>;
}
export declare const ACTION_DECORATOR_KEY: unique symbol;
export declare function CreateAction(params: {
    name: string;
    description: string;
    schema: z.ZodSchema;
}): (target: object, propertyKey: string, descriptor: PropertyDescriptor) => void;
export declare abstract class ActionProvider<TWalletProvider extends WalletProvider = WalletProvider> {
    readonly name: string;
    readonly actionProviders: ActionProvider<TWalletProvider>[];
    constructor(name: string, actionProviders: ActionProvider<TWalletProvider>[]);
    getActions(walletProvider: TWalletProvider): Action[];
    abstract supportsNetwork(network: Network): boolean;
}
