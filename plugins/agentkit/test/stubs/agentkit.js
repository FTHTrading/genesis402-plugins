// Typed stub of the parts of @coinbase/agentkit this provider uses. TEST ONLY.
// @coinbase/agentkit 0.10.4 pulls in viem, Solana, OpenSea, ZeroDev, Privy and more, so tests do not install it.
// This stub reproduces the documented interface from the upstream source, read 2026-10-06:
//   typescript/agentkit/src/action-providers/actionProvider.ts   (Action, ActionProvider.getActions)
//   typescript/agentkit/src/action-providers/actionDecorator.ts  (CreateAction: name prefixing, design:paramtypes check)
//   typescript/agentkit/src/network/types.ts                     (Network)
//   typescript/agentkit/src/wallet-providers (WalletProvider / EvmWalletProvider: getNetwork, toSigner, readContract)
// at https://github.com/coinbase/agentkit (package version 0.11.0 on main; 0.10.4 on npm).
import "reflect-metadata";
export class WalletProvider {
}
export class EvmWalletProvider extends WalletProvider {
}
export const ACTION_DECORATOR_KEY = Symbol("agentkit:action");
export function CreateAction(params) {
    return (target, propertyKey, descriptor) => {
        const prefixedActionName = `${target.constructor.name}_${params.name}`;
        const paramTypes = Reflect.getMetadata("design:paramtypes", target, propertyKey);
        if (paramTypes == null)
            throw new Error(`Failed to get parameters for action method ${propertyKey} on class ${target.constructor.name}`);
        if (paramTypes.length > 2)
            throw new Error(`Action method ${propertyKey} on class ${target.constructor.name} has more than 2 parameters`);
        const isWalletProvider = paramTypes.some((p) => p && p.prototype && (p === WalletProvider || p.prototype instanceof WalletProvider));
        const existing = Reflect.getMetadata(ACTION_DECORATOR_KEY, target.constructor) || new Map();
        existing.set(propertyKey, { name: prefixedActionName, description: params.description, schema: params.schema, invoke: descriptor.value, walletProvider: isWalletProvider });
        Reflect.defineMetadata(ACTION_DECORATOR_KEY, existing, target.constructor);
    };
}
export class ActionProvider {
    name;
    actionProviders;
    constructor(name, actionProviders) { this.name = name; this.actionProviders = actionProviders; }
    getActions(walletProvider) {
        const actions = [];
        for (const provider of [this, ...this.actionProviders]) {
            const map = Reflect.getMetadata(ACTION_DECORATOR_KEY, provider.constructor);
            if (!map)
                continue;
            for (const m of map.values()) {
                actions.push({ name: m.name, description: m.description, schema: m.schema, invoke: (schemaArgs) => { const args = []; if (m.walletProvider)
                        args[0] = walletProvider; args.push(schemaArgs); return m.invoke.apply(provider, args); } });
            }
        }
        return actions;
    }
}
