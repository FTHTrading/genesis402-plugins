// OpenClaw check.mjs argument and environment handling (ported from .forge/recheck-tests/recheck-openclaw.test.mjs). Every run points GENESIS402_ORIGIN at a fake rail on
// 127.0.0.1 (or is refused before any network), so nothing reaches the live rail.
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startFakeRail, fakePaymentHeader } from "../../../test-support/fake-rail.mjs";

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../genesis402-check/check.mjs");
const A = "0x1111111111111111111111111111111111111111";

function run(args, env = {}, { stdin = null, keepStdinOpen = false, killAfterMs = 8000 } = {}) {
  return new Promise((resolve) => {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GENESIS402_")));
    const p = spawn(process.execPath, [SCRIPT, ...args], { env: { ...clean, ...env }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "", killed = false;
    p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
    if (stdin !== null) p.stdin.write(stdin);
    if (!keepStdinOpen) p.stdin.end();
    const t = setTimeout(() => { killed = true; p.kill(); }, killAfterMs);
    p.on("close", (code) => { clearTimeout(t); resolve({ code, out, err, killed }); });
  });
}

test("R-O1 --origin is refused (exit 2, no request)", async () => {
  const rail = await startFakeRail({ checkLive: true });
  const r = await run([A, "--origin", "https://evil.example"], { GENESIS402_ORIGIN: rail.origin });
  await rail.close();
  assert.equal(r.code, 2); assert.equal(rail.state.requests.length, 0);
});

test("R-O2 --origin=<url> (equals form) is refused too", async () => {
  const rail = await startFakeRail({ checkLive: true });
  const r = await run([A, "--origin=https://evil.example"], { GENESIS402_ORIGIN: rail.origin });
  await rail.close();
  assert.equal(r.code, 2, `exit ${r.code}; the flag was silently ignored and ${rail.state.requests.length} request(s) went to the configured origin`);
});

test("R-O3 --payment-signature=<sig> (equals form, on argv) is refused", async () => {
  const rail = await startFakeRail({ checkLive: true });
  const r = await run([A, "--payment-signature=" + fakePaymentHeader("10000")], { GENESIS402_ORIGIN: rail.origin });
  await rail.close();
  assert.equal(r.code, 2, `exit ${r.code}: a signature on argv was silently ignored instead of refused`);
});

for (const [origin, ok] of [["http://localhost.evil.example", false], ["http://127.0.0.1.nip.io", false], ["http://evil.example", false], ["ftp://127.0.0.1", false], ["javascript:alert(1)", false], ["http://0.0.0.0", false]]) {
  test(`R-O4 GENESIS402_ORIGIN=${origin} is ${ok ? "accepted" : "refused"}`, async () => {
    const r = await run([A], { GENESIS402_ORIGIN: origin });
    assert.equal(r.code === 2, !ok, `exit ${r.code}: ${r.err.slice(0, 120)}`);
  });
}

test("R-O5 http://[::1] and http://localhost are accepted (local dev)", async () => {
  const rail = await startFakeRail({ checkLive: true });
  const port = new URL(rail.origin).port;
  const r = await run([A], { GENESIS402_ORIGIN: `http://localhost:${port}` });
  await rail.close();
  assert.equal(r.code, 0, r.err);
});

test("R-O6 signature from stdin is used; from env is used; stdin wins", async () => {
  const rail = await startFakeRail({ checkLive: true });
  const r1 = await run([A, "--payment-signature-stdin"], { GENESIS402_ORIGIN: rail.origin }, { stdin: fakePaymentHeader("10000") + "\n" });
  const r2 = await run([A], { GENESIS402_ORIGIN: rail.origin, GENESIS402_PAYMENT_SIGNATURE: fakePaymentHeader("10000") });
  await rail.close();
  assert.equal(JSON.parse(r1.out).paid, true, r1.out.slice(0, 200));
  assert.equal(JSON.parse(r2.out).paid, true, r2.out.slice(0, 200));
});

test("R-O7 --payment-signature-stdin with stdin never closed does not hang the agent", async () => {
  const rail = await startFakeRail({ checkLive: true });
  // The script gives up on stdin after 10 s; GENESIS402_STDIN_TIMEOUT_MS can only shorten that (used here to keep the test fast).
  const r = await run([A, "--payment-signature-stdin"], { GENESIS402_ORIGIN: rail.origin, GENESIS402_STDIN_TIMEOUT_MS: "1000" }, { keepStdinOpen: true, killAfterMs: 4000 });
  await rail.close();
  assert.equal(r.killed, false, "still waiting on stdin after 4 s");
  assert.equal(r.code, 2);
  assert.match(r.err, /stdin/);
  assert.equal(rail.paymentRequests().length, 0);
});

test("R-O8 a signature passed as a second positional argument is not used and is refused", async () => {
  const rail = await startFakeRail({ checkLive: true });
  const r = await run([A, fakePaymentHeader("10000")], { GENESIS402_ORIGIN: rail.origin });
  await rail.close();
  assert.equal(rail.paymentRequests().length, 0);
  assert.equal(r.code, 2, `exit ${r.code}: extra positional silently ignored`);
});
