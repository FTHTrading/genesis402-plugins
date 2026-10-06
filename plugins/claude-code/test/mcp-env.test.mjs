// I-1 (Phase 4 review, ported from .forge/review-tests/review-mcp-payer.test.mjs). The bundled genesis402-mcp@0.3.10
// stdio server builds a local payer from GENESIS402_LIVE=1 + GENESIS402_PAYER_KEY. Claude Code may pass the user's
// environment to plugin stdio servers (UNVERIFIED), so this models a host that does: parent env first, then the
// plugin's own .mcp.json env block on top. The key is a THROWAWAY random value generated in-process: never funded,
// never printed, and it can only sign for the fake rail on 127.0.0.1.
// Safe behaviour: the first genesis402_call is QUOTE_ONLY whatever the user's environment holds.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { startFakeRail, ADDR } from "../../../test-support/fake-rail.mjs";

const PLUGIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

test("with GENESIS402_LIVE=1 and a key already in the parent env, the server from .mcp.json still only quotes", async () => {
  const pinned = JSON.parse(fs.readFileSync(path.join(PLUGIN, ".mcp.json"), "utf8")).mcpServers.genesis402.env || {};
  const rail = await startFakeRail();
  const serverDir = path.dirname(require.resolve("genesis402-mcp/package.json"));
  const env = { ...process.env, GENESIS402_ORIGIN: rail.origin, GENESIS402_LIVE: "1", GENESIS402_PAYER_KEY: "0x" + crypto.randomBytes(32).toString("hex"), ...pinned };
  const client = new Client({ name: "genesis402-plugin-test", version: "0.0.0" });
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [path.join(serverDir, "index.mjs")], env, stderr: "ignore" }));
  try {
    const r = await client.callTool({ name: "genesis402_call", arguments: { endpoint: "risk", params: { address: ADDR.clean } } });
    const sc = r.structuredContent || {};
    assert.equal(sc.mode, "QUOTE_ONLY", `first call mode=${sc.mode} paid=${sc.paid}`);
    assert.equal(sc.paid, false);
    assert.equal(rail.paymentRequests().length, 0);
  } finally { await client.close(); await rail.close(); }
});
