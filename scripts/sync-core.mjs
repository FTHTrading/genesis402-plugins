// Copy shared/check-core.{mjs,d.ts} byte-for-byte into every plugin that vendors it.
// test/repo.test.mjs fails if any copy drifts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGETS = ["plugins/elizaos/src/vendor", "plugins/agentkit/src/vendor", "plugins/langchain/src/vendor", "plugins/openclaw/genesis402-check"];
for (const t of TARGETS) {
  const dir = path.join(ROOT, t);
  if (!fs.existsSync(path.dirname(dir))) { console.log(`skip ${t} (plugin folder not created yet)`); continue; }
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ["check-core.mjs", "check-core.d.mts"]) fs.copyFileSync(path.join(ROOT, "shared", f), path.join(dir, f));
  console.log(`synced ${t}`);
}
