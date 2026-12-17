// Opt-in live contract test against GAIB Token Kiosk (and Genesis402 for unpaid payee quote).
// Skipped unless TOKEN_KIOSK_LIVE_CONTRACT=1. Makes ONLY free/unpaid requests and sends zero payment headers.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_TOKEN_KIOSK_ORIGIN,
  checkHealth,
  getBalance,
  guardedTopupFetchFor,
  listModels,
  listPricings,
  quoteTopup,
  topupBalance,
} from "../src/index.ts";

const LIVE = process.env.TOKEN_KIOSK_LIVE_CONTRACT === "1";
const ORIGIN = (process.env.TOKEN_KIOSK_LIVE_ORIGIN || DEFAULT_TOKEN_KIOSK_ORIGIN).replace(/\/$/, "");
const TEST_WALLET = "0x14B444dFCC6b518a8AcA42d11A91476035E42c40";

describe(
  "live Token Kiosk contract (TOKEN_KIOSK_LIVE_CONTRACT=1, unpaid only)",
  { skip: LIVE ? false : "set TOKEN_KIOSK_LIVE_CONTRACT=1 to run against live Token Kiosk (free requests only)" },
  () => {
    test("GET /health, /v1/models, /v1/pricings, and /v1/balance succeed", async () => {
      const h = await checkHealth({ origin: ORIGIN });
      assert.equal(h.ok, true);

      const m = await listModels({ origin: ORIGIN });
      assert.equal(m.ok, true);
      if (m.ok) assert.ok(m.count > 0, "live catalog returns models");

      const p = await listPricings({ origin: ORIGIN });
      assert.equal(p.ok, true);
      if (p.ok) assert.ok(p.count > 0, "live pricings returns entries");

      const b = await getBalance(TEST_WALLET, { origin: ORIGIN });
      assert.equal(b.ok, true);
      if (b.ok) assert.ok(b.availableMicroUsdc >= 0n);
    });

    test("unpaid POST /v1/topup ($5.00) returns HTTP 402 with Base & Arbitrum USDC/USDT lanes and guarded fetch accepts it", async () => {
      const out = await quoteTopup({ amountMicroUsdc: 5_000_000n }, { origin: ORIGIN });
      assert.equal(out.status, "payment_required");
      assert.equal(out.paid, false);
      assert.equal(out.quote.atomic, "5000000");
      assert.equal(out.quote.network, "eip155:8453");
      assert.equal(out.quote.assetSymbol, "USDC");
      assert.equal(out.quote.transferMethod, "eip3009");
      assert.ok(out.allLanes.some((l) => l.network === "eip155:8453" && l.assetSymbol === "USDT" && l.transferMethod === "permit2"));
      assert.ok(out.allLanes.some((l) => l.network === "eip155:42161" && l.assetSymbol === "USDC"));
      assert.ok(out.allLanes.some((l) => l.network === "eip155:42161" && l.assetSymbol === "USDT"));

      const guard = guardedTopupFetchFor(ORIGIN, out.quote);
      const res = await guard.fetch(ORIGIN + "/v1/topup", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: '{"amount":5}',
      });
      assert.equal(res.status, 402);
      assert.equal(guard.tripped, null);
      assert.equal(guard.paymentSent, false);
    });

    test("unpaid topupBalance with Genesis402 checkPayee quotes $0.01 for Token Kiosk's real payTo (zero spent)", async () => {
      const out = await topupBalance(
        { amountUsd: "5.00" },
        {
          origin: ORIGIN,
          checkPayee: { enabled: true },
        }
      );
      assert.equal(out.status, "payee_check_required");
      assert.equal(out.paid, false);
      assert.equal(out.payeeCheck.status, "payment_required");
      if (out.payeeCheck.status === "payment_required") {
        assert.equal(out.payeeCheck.price.usd, 0.01);
        assert.equal(out.payeeCheck.paid, false);
      }
    });
  }
);
