// Repo-wide properties: vendored core is identical everywhere, user-facing copy has no forbidden claims,
// and no source reads a key-like env var or setting (brief S5).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR_TARGETS = [
  "plugins/elizaos/src/vendor",
  "plugins/agentkit/src/vendor",
  "plugins/langchain/src/vendor",
  "plugins/token-kiosk/src/vendor",
  "plugins/openclaw/genesis402-check"
];
const CORE_FILES = ["check-core.mjs", "check-core.d.mts"];

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if ([".git", "node_modules", "dist", ".forge"].includes(e.name)) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

test("vendored check core is byte-identical to shared/ in every plugin", () => {
  for (const f of CORE_FILES) {
    const want = fs.readFileSync(path.join(ROOT, "shared", f), "utf8");
    for (const t of VENDOR_TARGETS) {
      const p = path.join(ROOT, t, f);
      assert.ok(fs.existsSync(p), `missing ${t}/${f} (run npm run sync-core)`);
      assert.equal(fs.readFileSync(p, "utf8"), want, `${t}/${f} drifted from shared/${f} (run npm run sync-core)`);
    }
  }
});

// Presence pack §2.4 plus the task's certainty list. Test files, ADRs and .forge are excluded: they name these
// strings in order to forbid them.
const FORBIDDEN = [
  /\bguarantee[ds]?\b/i, /\binsured\b/i, /\blicensed\b/i, /\bcompliant\b/i, /\bcertified\b/i, /\bapproved\b/i,
  /\btrusted by\b/i, /\binstitutional-grade\b/i, /\bleading\b/i, /\blargest\b/i, /\bpartner\b/i,
  /\bcustod(y|ian|ial)\b/i, /\bbank\b/i, /\bsafe\b/i, /\bverified\b/i, /\banchored\b/i,
  /bitgo/i, /fireblocks/i, /unykorn 7777/i, /troptions/i, /2549008J7LUHSQ73SI26/, /\bUBEC\b/,
  /\b7331\b/, /\b7332\b/, /\bcleared\b/i
];
const USER_FACING = /\.(md|mjs|ts|json|txt)$/;
const EXCLUDE = (rel) => /(^|\/)test(s)?\//.test(rel) || /\.test\.(mjs|ts)$/.test(rel) || rel.startsWith(".github/") || rel.startsWith("docs/decisions/") || rel.startsWith("test-support/") || rel.endsWith("package-lock.json") || rel === "package.json" || rel === "COMMERCIAL.md" || rel === "SECURITY.md";

test("no forbidden or certainty claims in any user-facing file", () => {
  const hits = [];
  for (const abs of walk(ROOT)) {
    const rel = path.relative(ROOT, abs).split(path.sep).join("/");
    if (!USER_FACING.test(rel) || EXCLUDE(rel)) continue;
    const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => { for (const re of FORBIDDEN) if (re.test(line)) hits.push(`${rel}:${i + 1} ${re} :: ${line.trim().slice(0, 120)}`); });
  }
  assert.deepEqual(hits, []);
});

test("no source reads a key, secret, seed or mnemonic from env or settings (S5)", () => {
  const hits = [];
  const KEYISH = /(process\.env\.|process\.env\[|getSetting\(|env:\s*\[?)[^\n]*(PRIVATE|SECRET|SEED|MNEMONIC|_KEY\b|KEY")/i;
  for (const abs of walk(ROOT)) {
    const rel = path.relative(ROOT, abs).split(path.sep).join("/");
    if (!/\.(mjs|ts|json|md)$/.test(rel) || EXCLUDE(rel)) continue;
    fs.readFileSync(abs, "utf8").split(/\r?\n/).forEach((line, i) => { if (KEYISH.test(line)) hits.push(`${rel}:${i + 1} ${line.trim()}`); });
  }
  assert.deepEqual(hits, []);
});

test("every plugin folder README records its primary-source doc URL and version", () => {
  for (const d of ["plugins/elizaos", "plugins/agentkit", "plugins/claude-code", "plugins/openclaw", "plugins/langchain", "plugins/token-kiosk"]) {
    const p = path.join(ROOT, d, "README.md");
    assert.ok(fs.existsSync(p), `${d}/README.md missing`);
    const t = fs.readFileSync(p, "utf8");
    assert.match(t, /Primary source/i, `${d}/README.md has no "Primary source" section`);
    assert.match(t, /https:\/\//, `${d}/README.md has no doc URL`);
    assert.match(t, /\b\d+\.\d+\.\d+\b/, `${d}/README.md has no version`);
  }
});

test("I-8: all-rights-reserved LICENSE (UnyKorn LLC) at the root and in every package; license fields match", () => {
  for (const d of [".", "plugins/elizaos", "plugins/agentkit", "plugins/langchain", "plugins/token-kiosk", "plugins/claude-code"]) {
    const p = path.join(ROOT, d, "LICENSE");
    assert.ok(fs.existsSync(p), `${d}/LICENSE missing`);
    const t = fs.readFileSync(p, "utf8");
    assert.match(t, /^Copyright \(c\) 2026 UnyKorn LLC\. All rights reserved\./);
    assert.match(t, /Copyright \(c\) 2026 UnyKorn LLC/);
  }
  for (const d of ["plugins/elizaos", "plugins/agentkit", "plugins/langchain", "plugins/token-kiosk"]) {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, d, "package.json"), "utf8"));
    assert.equal(pkg.license, "SEE LICENSE IN LICENSE", d);
    assert.ok(pkg.files.includes("LICENSE"), `${d} files[] ships LICENSE`);
  }
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, "plugins/claude-code/.claude-plugin/plugin.json"), "utf8")).license, "SEE LICENSE IN LICENSE");
  assert.match(fs.readFileSync(path.join(ROOT, "plugins/openclaw/README.md"), "utf8"), /MIT-0/);
});

test("I-9: delegated flag decisions await Kevan's confirmation; copy ADRs stay Proposed", { skip: !fs.existsSync(path.join(ROOT, ".forge/founder-flags.md")) && "internal .forge/ not in the public repo" }, () => {
  const flags = fs.readFileSync(path.join(ROOT, ".forge/founder-flags.md"), "utf8");
  for (const id of ["F-31-1", "F-31-2", "F-31-3", "F-31-4", "F-31-5", "F-31-6", "F-31-7"]) {
    const start = flags.indexOf(`### ${id} `);
    assert.ok(start >= 0, `${id} missing`);
    const next = flags.indexOf("\n### ", start + 5);
    const entry = flags.slice(start, next < 0 ? undefined : next);
    assert.ok(entry.includes("Decided by Claude under Kevan's delegation, 2026-10-06; awaiting Kevan's confirmation before publish"), `${id} wording`);
  }
  assert.doesNotMatch(flags, /^## RESOLVED/m);
  for (const f of ["ADR-0001-marketing-copy.md", "ADR-0002-verdict-words-and-notice.md"]) {
    assert.match(fs.readFileSync(path.join(ROOT, "docs/decisions", f), "utf8"), /\*\*Status:\*\* Proposed/);
  }
});

// Re-review M-R9 and I-R2: user-facing documents use the rail's own wording gate (clear, clean and the compliance
// phrasings refused too), and every plugin README says the plugins pay over x402 only.
const DOC_FORBIDDEN = [/\bclear\b/i, /\bclean\b/i, /\bcleared\b/i, /sanctions screening/i, /compliance screening/i, /aml check/i, /\baudited\b/i, /risk-free/i, /\b(anonymous|unlinkable)\b/i, /never shows who paid/i, /\bins(ured|urance)\b/i];
test("user-facing documents pass the rail's wording gate (M-R9)", () => {
  const hits = [];
  for (const abs of walk(ROOT)) {
    const rel = path.relative(ROOT, abs).split(path.sep).join("/");
    if (!/\.(md|json)$/.test(rel) || EXCLUDE(rel)) continue;
    fs.readFileSync(abs, "utf8").split(/\r?\n/).forEach((line, i) => { for (const re of DOC_FORBIDDEN) if (re.test(line)) hits.push(`${rel}:${i + 1} ${re} :: ${line.trim().slice(0, 120)}`); });
  }
  assert.deepEqual(hits, []);
});
test("every plugin README says x402 only (I-R2)", () => {
  for (const d of ["plugins/elizaos", "plugins/agentkit", "plugins/claude-code", "plugins/openclaw", "plugins/langchain", "plugins/token-kiosk"]) {
    assert.match(fs.readFileSync(path.join(ROOT, d, "README.md"), "utf8"), /x402 only/i, d);
  }
});
