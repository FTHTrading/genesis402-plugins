// Copy shared/check-core.{mjs,d.mts} byte-for-byte into every plugin that vendors it,
// and shared/{erc8004-core,receipt-core}.{mjs,d.mts} into SDK vendor folders.
// test/repo.test.mjs fails if any copy drifts.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CHECK_TARGETS = [
"plugins/elizaos/src/vendor",
"plugins/agentkit/src/vendor",
"plugins/langchain/src/vendor",
"plugins/token-kiosk/src/vendor",
"plugins/openclaw/genesis402-check",
];
const EXTENDED_TARGETS = [
"plugins/elizaos/src/vendor",
"plugins/agentkit/src/vendor",
"plugins/langchain/src/vendor",
"plugins/token-kiosk/src/vendor",
];
const CHECK_FILES = ["check-core.mjs", "check-core.d.mts"];
const EXTENDED_FILES = [
"erc8004-core.mjs",
"erc8004-core.d.mts",
"receipt-core.mjs",
"receipt-core.d.mts",
];

for (const t of CHECK_TARGETS) {
const dir = path.join(ROOT, t);
if (!fs.existsSync(path.dirname(dir))) { console.log(`skip ${t} (plugin folder not created yet)`); continue; }
fs.mkdirSync(dir, { recursive: true });
for (const f of CHECK_FILES) fs.copyFileSync(path.join(ROOT, "shared", f), path.join(dir, f));
console.log(`synced ${t}`);
}

for (const t of EXTENDED_TARGETS) {
const dir = path.join(ROOT, t);
if (!fs.existsSync(path.dirname(dir))) continue;
fs.mkdirSync(dir, { recursive: true });
for (const f of EXTENDED_FILES) fs.copyFileSync(path.join(ROOT, "shared", f), path.join(dir, f));
console.log(`synced extended -> ${t}`);
}
