// I-5: the /risk fallback is classified on the structured status field only, never on free text.
// Two layers:
//   1. Fixture bodies in the shape the rail's _ops_risk.cjs produces today (screen rows carry source + status) and the
//      shape task 35 adds (list_type + screen_state per row). Always run.
//   2. The rail's own run(), with its upstream https.get stubbed in-process, when the rail checkout is present
//      (G402_RAIL_RISK, path to the rail _ops_risk.cjs). Skipped otherwise. Ported from the Phase 4 review.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import * as core from "../check-core.mjs";

const A = "0x1111111111111111111111111111111111111111";
const row = (source, status, evidence = "Not listed.", extra = {}) => ({ name: "screen:" + source.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""), severity: status === "CLEAR" ? "clear" : "high", evidence, source, status, ...extra });
const body = (verdict, signals) => ({ type: "risk", verdict, subject: { address: A, chain: "base", kind: "eoa" }, signals, sources: [{ name: "blockchainfraud_registry", ok: true }], generated_at: "2026-10-06T00:00:00Z", evidence_hash: "sha256:" + "ab".repeat(32) });
const OFAC = "OFAC SDN (Treasury)";
const SCAM = "Community scam-address blocklists";
const CASE = "BlockchainFraud case registry";
const clean = [row(SCAM, "CLEAR"), row(CASE, "CLEAR")];

describe("status-only classification (today's /risk rows)", () => {
  for (const status of ["HIT", "LISTED", "MATCH", "MATCHED", "hit", " Match "]) {
    test(`OFAC SDN row with status ${JSON.stringify(status)} blocks`, () => {
      const n = core.normalizeResult(body("listed", [row(OFAC, status, "Address appears on the OFAC SDN list."), ...clean]), "/risk");
      assert.equal(n.verdict, "block");
      assert.ok(core.hasReason(n, "OFAC_SDN_ADDRESS"));
    });
  }
  test("a real OFAC HIT whose text names an SDGT (terrorist) programme still blocks: text is never read", () => {
    const n = core.normalizeResult(body("listed", [row(OFAC, "HIT", "Address appears on the OFAC SDN list. Program: SDGT (Specially Designated Global Terrorist)."), ...clean]), "/risk");
    assert.equal(n.verdict, "block", JSON.stringify(n.reasons));
  });
  test("a real OFAC HIT whose text says 'unknown' or 'error' still blocks", () => {
    const n = core.normalizeResult(body("listed", [row(OFAC, "HIT", "Entity DOB unknown. Data error flagged by the publisher."), ...clean]), "/risk");
    assert.equal(n.verdict, "block");
  });
  for (const status of ["STALE", "UNAVAILABLE", "ERROR", "TIMEOUT", "", "SOMETHING_NEW"]) {
    test(`OFAC row with status ${JSON.stringify(status)} is review with coverage partial, never block`, () => {
      const n = core.normalizeResult(body("listed", [row(OFAC, status, "HIT HIT HIT exact match"), ...clean]), "/risk");
      assert.equal(n.verdict, "review", n.headline);
      assert.equal(n.coverage, "partial");
      assert.ok(core.hasReason(n, "LIST_UNAVAILABLE"));
      assert.ok(!core.hasReason(n, "OFAC_SDN_ADDRESS"));
    });
  }
  test("a hit from a source that only looks like OFAC (not the exact OFAC SDN source) does not block", () => {
    const n = core.normalizeResult(body("listed", [row("Community OFAC-like mirror", "HIT"), ...clean]), "/risk");
    assert.equal(n.verdict, "review");
    assert.ok(core.hasReason(n, "SCAM_LIST_ADDRESS"));
  });
  test("a community-list HIT is review, never block", () => {
    const n = core.normalizeResult(body("listed", [row(OFAC, "CLEAR"), row(SCAM, "HIT", "Reported as a phishing drainer."), row(CASE, "CLEAR")]), "/risk");
    assert.equal(n.verdict, "review");
    assert.ok(core.hasReason(n, "SCAM_LIST_ADDRESS"));
  });
});

describe("task 35 rows: list_type + screen_state are preferred when present", () => {
  const t35 = (source, status, listType, state, severity) => ({ ...row(source, status), severity, list_type: listType, screen_state: state });
  test("official_sanctions_list + hit blocks", () => {
    const n = core.normalizeResult(body("listed", [t35(OFAC, "HIT", "official_sanctions_list", "hit", "high"), t35(SCAM, "CLEAR", "community_blocklist", "clear", "clear")]), "/risk");
    assert.equal(n.verdict, "block");
  });
  test("community_blocklist + hit is review", () => {
    const n = core.normalizeResult(body("listed", [t35(OFAC, "CLEAR", "official_sanctions_list", "clear", "clear"), t35(SCAM, "HIT", "community_blocklist", "hit", "high")]), "/risk");
    assert.equal(n.verdict, "review");
    assert.ok(core.hasReason(n, "SCAM_LIST_ADDRESS"));
  });
  test("official list with screen_state unavailable is review, partial", () => {
    const n = core.normalizeResult(body("low_risk", [t35(OFAC, "UNAVAILABLE", "official_sanctions_list", "unavailable", "unavailable"), t35(SCAM, "CLEAR", "community_blocklist", "clear", "clear")]), "/risk");
    assert.equal(n.verdict, "review");
    assert.equal(n.coverage, "partial");
    assert.ok(core.hasReason(n, "LIST_UNAVAILABLE"));
  });
  test("a row that is not a list (list_type null) is never a listing", () => {
    const n = core.normalizeResult(body("low_risk", [t35("Offline address validation", "HIT", null, "not_a_list", "unavailable"), t35(OFAC, "CLEAR", "official_sanctions_list", "clear", "clear")]), "/risk");
    assert.notEqual(n.verdict, "block");
    assert.ok(!core.hasReason(n, "OFAC_SDN_ADDRESS"));
    assert.ok(!core.hasReason(n, "SCAM_LIST_ADDRESS"));
  });
});

const RAIL = process.env.G402_RAIL_RISK || "";
describe("against the rail's own run() (skipped without the rail checkout)", { skip: fs.existsSync(RAIL) ? false : `rail not found at ${RAIL}` }, () => {
  const require = createRequire(import.meta.url);
  const https = require("https");
  const original = https.get;
  let routes = {};
  const stubbed = (url, _opts, cb) => {
    const req = new EventEmitter(); req.destroy = () => {};
    setImmediate(() => {
      const key = Object.keys(routes).find((k) => String(url).includes(k));
      const r = key ? routes[key] : { status: 404, json: { message: "not found" } };
      if (r.error) return req.emit("error", new Error(r.error));
      const res = new EventEmitter(); res.statusCode = r.status; cb(res); res.emit("data", JSON.stringify(r.json)); res.emit("end");
    });
    return req;
  };
  const old = Math.floor(Date.now() / 1000) - 400 * 86400;
  const txs = Array.from({ length: 10 }, (_, i) => ({ timeStamp: String(old + i), from: "0x" + String(i).repeat(40).slice(0, 40), to: "0xabc0000000000000000000000000000000000000" }));
  const upstream = (rows, regDown = false) => {
    routes = {
      "/api/registry": regDown ? { error: "timeout" } : { status: 200, json: { subjects: [{ results: rows }] } },
      "/api/v2/addresses/": { status: 200, json: { is_contract: false, is_scam: false } },
      "action=txlist": { status: 200, json: { result: txs } },
      "action=tokentx": { status: 200, json: { result: [] } }
    };
  };
  const map = async (rows, regDown) => {
    https.get = stubbed;
    try {
      const risk = require(RAIL);
      upstream(rows, regDown);
      return core.normalizeResult(await risk.run({ address: A, chain: "base" }), "/risk");
    } finally { https.get = original; }
  };
  const R = (source, status, summary) => ({ source, status, summary });
  test("OFAC HIT -> block", async () => { assert.equal((await map([R(OFAC, "HIT", "Listed."), R(SCAM, "CLEAR", "Not listed."), R(CASE, "CLEAR", "Not listed.")])).verdict, "block"); });
  test("OFAC HIT with SDGT (terrorist) text -> block", async () => { assert.equal((await map([R(OFAC, "HIT", "Program: SDGT (Specially Designated Global Terrorist)."), R(SCAM, "CLEAR", "Not listed."), R(CASE, "CLEAR", "Not listed.")])).verdict, "block"); });
  test("OFAC STALE -> review, never block", async () => { const n = await map([R(OFAC, "STALE", "List is 3 days old."), R(SCAM, "CLEAR", "Not listed."), R(CASE, "CLEAR", "Not listed.")]); assert.equal(n.verdict, "review"); assert.equal(n.coverage, "partial"); });
  test("community HIT -> review", async () => { assert.equal((await map([R(OFAC, "CLEAR", "Not listed."), R(SCAM, "HIT", "Drainer."), R(CASE, "CLEAR", "Not listed.")])).verdict, "review"); });
  test("registry down -> review, partial", async () => { const n = await map([], true); assert.equal(n.verdict, "review"); assert.equal(n.coverage, "partial"); });
  test("all clear -> pass", async () => { assert.equal((await map([R(OFAC, "CLEAR", "Not listed."), R(SCAM, "CLEAR", "Not listed."), R(CASE, "CLEAR", "Not listed.")])).verdict, "pass"); });
});
