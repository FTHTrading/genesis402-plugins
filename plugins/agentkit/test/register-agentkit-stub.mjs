// TEST ONLY: resolve "@coinbase/agentkit" to the typed stub so tests run without installing the full SDK.
// Production code imports the real package name unchanged.
import { register } from "node:module";

register("data:text/javascript," + encodeURIComponent(`
const STUB = ${JSON.stringify(new URL("./stubs/agentkit.ts", import.meta.url).href)};
export async function resolve(specifier, context, next) {
  if (specifier === "@coinbase/agentkit") return { url: STUB, shortCircuit: true };
  return next(specifier, context);
}
`));
