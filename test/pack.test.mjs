// I-7: every publishable npm package builds on pack (prepack) and its tarball carries dist/ and LICENSE.
// Runs `npm pack --dry-run --json`, which triggers prepack (the build) but writes no tarball and publishes nothing.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

for (const d of ["plugins/agentkit", "plugins/elizaos", "plugins/langchain", "plugins/token-kiosk"]) {
  test(`${d}: prepack builds, and npm pack lists dist/ and LICENSE`, () => {
    const dir = path.join(ROOT, d);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    assert.match(pkg.scripts.prepack || "", /npm run build/, "prepack runs the build");
    const out = execSync("npm pack --dry-run --json --ignore-scripts=false", { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    const files = JSON.parse(out.slice(out.indexOf("[")))[0].files.map((f) => f.path);
    for (const want of ["dist/index.js", "dist/index.d.ts", "dist/vendor/check-core.mjs", "dist/vendor/check-core.d.mts", "LICENSE", "README.md", "package.json"]) {
      assert.ok(files.includes(want), `${d} tarball is missing ${want}: ${files.join(", ")}`);
    }
    assert.ok(!files.some((f) => /(^|\/)test\//.test(f) || f.endsWith(".test.ts")), "no tests in the tarball");
  });
}
