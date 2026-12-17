// Run every suite in this repo: shared core + repo-wide checks, then each plugin's own tests.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const suites = [["repo + shared core", "."], ["elizaos", "plugins/elizaos"], ["agentkit", "plugins/agentkit"], ["claude-code", "plugins/claude-code"], ["openclaw", "plugins/openclaw"], ["langchain", "plugins/langchain"], ["token-kiosk", "plugins/token-kiosk"]];
let failed = 0;
for (const [name, dir] of suites) {
  const script = dir === "." ? "test:root" : "test";
  const r = spawnSync(`npm run -s ${script}`, { cwd: path.join(ROOT, dir), shell: true, encoding: "utf8" });
  const out = (r.stdout || "") + (r.stderr || "");
  const pass = out.match(/ℹ pass (\d+)/)?.[1] ?? "?"; const fail = out.match(/ℹ fail (\d+)/)?.[1] ?? "?";
  console.log(`${name.padEnd(20)} pass ${pass}  fail ${fail}  exit ${r.status}`);
  if (r.status !== 0) { failed++; console.log(out.split("\n").filter((l) => /✖|Error/.test(l)).slice(0, 10).join("\n")); }
}
process.exitCode = failed ? 1 : 0;
