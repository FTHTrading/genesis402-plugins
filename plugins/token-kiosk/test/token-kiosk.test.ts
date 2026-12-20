import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { startFakeRail, ADDR, PAY_TO, fakePayer } from "../../../test-support/fake-rail.mjs";
import {
  DEFAULT_MAX_TOPUP_MICRO_USDC,
  MAY_BE_TAKEN,
  MIN_TOPUP_MICRO_USDC,
  MPP_REFUSED,
  QUOTE_CHANGED,
  TOKEN_KIOSK_LANES,
  buildSiweMessage,
  buildTopupRequestBody,
  chatCompletion,
  checkHealth,
  checkSignedTopupPayment,
  createApiKey,
  createTokenKioskAdapter,
  effectiveTopupCapMicroUsdc,
  formatMicroUsdc,
  formatUsdLabel,
  getAuthNonce,
  getBalance,
  getTopups,
  getUsage,
  guardedTopupFetchFor,
  listModels,
  listPricings,
  parseAtomicMicroUsdc,
  parseUsdToMicroUsdc,
  quoteTopup,
  topupBalance,
  type TopupQuote,
} from "../src/index.ts";

const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const KIOSK_PAY_TO = "0xc9c7ec59a13d5b6d9d3c810095dd29884d615899";
const TEST_WALLET = "0x14B444dFCC6b518a8AcA42d11A91476035E42c40";

function fakeEip3009Header(atomic: string, network: string, payTo: string, asset: string) {
  return b64({
    x402Version: 2,
    accepted: { scheme: "exact", network, asset, amount: atomic, payTo },
    payload: {
      signature: "0x" + "22".repeat(65),
      authorization: {
        from: TEST_WALLET,
        to: payTo,
        value: atomic,
      },
    },
  });
}

function fakePermit2Header(atomic: string, network: string, payTo: string, asset: string) {
  return b64({
    x402Version: 2,
    accepted: { scheme: "exact", network, asset, amount: atomic, payTo },
    payload: {
      signature: "0x" + "33".repeat(65),
      permit2Authorization: {
        permitted: { token: asset, amount: atomic },
        spender: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
        witness: { to: payTo },
      },
      transferDetails: { to: payTo, requestedAmount: atomic },
    },
  });
}

async function startFakeTokenKiosk() {
  const state = {
    payTo: KIOSK_PAY_TO,
    balanceMicroUsdc: 4_847_848n,
    requests: [] as Array<{ method: string; path: string; headers: http.IncomingHttpHeaders; body: string }>,
    nextTopupBehavior: "normal" as "normal" | "500_on_paid" | "redirect_on_paid" | "price_drift_on_second" | "oversized",
    topupProbes: 0,
    chatStatus: 200 as 200 | 402 | 429 | 401,
  };

  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      state.requests.push({ method: req.method || "GET", path: url.pathname + url.search, headers: { ...req.headers }, body: raw });
      const send = (status: number, body: unknown, headers: Record<string, string> = {}) => {
        res.writeHead(status, { "content-type": "application/json", connection: "close", ...headers });
        res.end(JSON.stringify(body));
      };

      if (req.method === "GET" && url.pathname === "/health") {
        return send(200, { status: "ok" });
      }
      if (req.method === "GET" && url.pathname === "/v1/models") {
        if (state.nextTopupBehavior === "oversized") {
          state.nextTopupBehavior = "normal";
          const big = { object: "list", data: [{ id: "pad", pad: "x".repeat(2_200_000) }] };
          return send(200, big);
        }
        const brand = url.searchParams.get("brand") || "token-kiosk";
        return send(200, { object: "list", data: [{ id: "deepseek-v4.1-flash-1214", owned_by: brand }] });
      }
      if (req.method === "GET" && url.pathname === "/v1/pricings") {
        return send(200, { object: "list", data: [{ id: "deepseek-v4.1-flash-1214", pricing: { prompt_price_per_1m: 0.1 } }] });
      }
      if (req.method === "GET" && url.pathname.startsWith("/v1/balance/")) {
        return send(200, { wallet: TEST_WALLET.toLowerCase(), available_usd: Number(state.balanceMicroUsdc), available_usdc: Number(state.balanceMicroUsdc) });
      }
      if (req.method === "GET" && url.pathname.startsWith("/v1/usage/")) {
        const auth = req.headers.authorization;
        const msg = url.searchParams.get("message");
        const sig = url.searchParams.get("signature");
        if (auth !== "Bearer sk-test-token" && (!msg || !sig)) {
          return send(401, { error: "UNAUTHORIZED", message: "Invalid credentials" });
        }
        return send(200, { wallet: TEST_WALLET.toLowerCase(), balance_usdc: Number(state.balanceMicroUsdc), keys: [] });
      }
      if (req.method === "GET" && url.pathname.startsWith("/v1/topups/")) {
        const auth = req.headers.authorization;
        if (auth !== "Bearer sk-test-token") {
          return send(401, { error: "UNAUTHORIZED", message: "Invalid API key" });
        }
        return send(200, { wallet: TEST_WALLET.toLowerCase(), network: "Base (Mainnet)", topups: [{ id: 1, amount_usdc: 5000000 }] });
      }
      if (req.method === "GET" && url.pathname === "/v1/auth/nonce") {
        return send(200, { nonce: "AbCdEf123456" });
      }
      if (req.method === "POST" && url.pathname === "/v1/auth/keys") {
        const j = JSON.parse(raw || "{}");
        if (!j.message || !j.signature) return send(401, { error: "UNAUTHORIZED", message: "SIWE required" });
        return send(201, { id: 7, label: j.label || null, key: "sk-" + "a".repeat(64) });
      }
      if (req.method === "POST" && url.pathname === "/v1/chat/completions") {
        if (req.headers.authorization !== "Bearer sk-test-token") {
          return send(401, { error: "UNAUTHORIZED", message: "Invalid API key" });
        }
        const routingHeaders = {
          "x-request-id": "req-abc-123",
          "x-token-kiosk-routed-model": "deepseek-v4.1-flash-1214",
          "x-token-kiosk-router-tier": "fast",
          "x-token-kiosk-router-latency-ms": "18",
        };
        if (state.chatStatus === 401) {
          return send(401, { error: "UNAUTHORIZED", message: "Invalid API key" }, routingHeaders);
        }
        if (state.chatStatus === 402) {
          return send(402, { error: "INSUFFICIENT_BALANCE", message: "Insufficient balance" }, routingHeaders);
        }
        if (state.chatStatus === 429) {
          return send(429, { error: "RATE_LIMITED", message: "Rate limit exceeded" }, routingHeaders);
        }
        return send(200, { id: "chatcmpl-1", choices: [{ message: { role: "assistant", content: "ok" } }] }, routingHeaders);
      }
      if (req.method === "POST" && url.pathname === "/v1/topup") {
        if (state.nextTopupBehavior === "oversized") {
          state.nextTopupBehavior = "normal";
          return send(402, { error: "oversized", pad: "x".repeat(300_000) });
        }
        const parsed = JSON.parse(raw || "{}");
        const micro = parseUsdToMicroUsdc(String(parsed.amount ?? ""));
        if (micro === null || micro < MIN_TOPUP_MICRO_USDC) {
          return send(400, { error: "VALIDATION_ERROR", message: "amount >= 1 required" });
        }
        const xp = req.headers["x-payment"] || req.headers["payment-signature"];
        if (!xp) {
          state.topupProbes += 1;
          const quotedAtomic =
            state.nextTopupBehavior === "price_drift_on_second" && state.topupProbes > 1
              ? (micro + 1_000_000n).toString()
              : micro.toString();
          const accepts = TOKEN_KIOSK_LANES.map((l) => ({
            scheme: "exact",
            network: l.network,
            amount: quotedAtomic,
            maxAmountRequired: quotedAtomic,
            payTo: state.payTo,
            maxTimeoutSeconds: 300,
            asset: l.asset,
            extra: { assetTransferMethod: l.transferMethod },
          }));
          const pr = { x402Version: 2, accepts };
          return send(402, pr, {
            "payment-required": b64(pr),
            "www-authenticate": 'Payment realm="should-be-stripped"',
          });
        }
        if (state.nextTopupBehavior === "500_on_paid") {
          state.nextTopupBehavior = "normal";
          return send(500, { error: "INTERNAL_ERROR", message: "boom after payment" });
        }
        if (state.nextTopupBehavior === "redirect_on_paid") {
          state.nextTopupBehavior = "normal";
          res.writeHead(302, { location: "https://evil.example/steal", connection: "close" });
          return res.end();
        }
        state.balanceMicroUsdc += micro;
        return send(
          200,
          { credited_usdc: Number(micro), balance_usdc: Number(state.balanceMicroUsdc) },
          { "payment-response": b64({ success: true, transaction: "0x" + "de".repeat(32) }) }
        );
      }
      return send(404, { error: "NOT_FOUND" });
    });
  });

  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return {
    origin,
    state,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

describe("integer-only money math", () => {
  test("parses exact USD decimals into bigint micro-USDC and rejects floats/negatives/>6 decimals", () => {
    assert.equal(parseUsdToMicroUsdc("5"), 5_000_000n);
    assert.equal(parseUsdToMicroUsdc("5.00"), 5_000_000n);
    assert.equal(parseUsdToMicroUsdc("1.234567"), 1_234_567n);
    assert.equal(parseUsdToMicroUsdc("-1"), null);
    assert.equal(parseUsdToMicroUsdc("1e6"), null);
    assert.equal(parseUsdToMicroUsdc("1.1234567"), null);
    assert.equal(parseUsdToMicroUsdc(""), null);
  });

  test("parses atomic integers, formats labels, and builds exact JSON body without float conversion", () => {
    assert.equal(parseAtomicMicroUsdc(5_000_000), 5_000_000n);
    assert.equal(parseAtomicMicroUsdc("4847848"), 4_847_848n);
    assert.equal(parseAtomicMicroUsdc(1.5), null);
    assert.equal(parseAtomicMicroUsdc(-5n), null);
    assert.equal(formatMicroUsdc(5_000_000n), "5");
    assert.equal(formatMicroUsdc(1_500_000n), "1.5");
    assert.equal(formatMicroUsdc(4_847_848n), "4.847848");
    assert.equal(formatUsdLabel(5_000_000n), "$5.00");
    assert.equal(formatUsdLabel(1_500_000n), "$1.50");
    assert.equal(formatUsdLabel(4_847_848n), "$4.847848");
    assert.equal(buildTopupRequestBody(5_000_000n), '{"amount":5}');
    assert.equal(buildTopupRequestBody(1_250_000n), '{"amount":1.25}');
    assert.throws(() => buildTopupRequestBody(999_999n), RangeError);
  });

  test("effectiveTopupCapMicroUsdc clamps to built-in max and rejects invalid/non-positive caps", () => {
    assert.equal(effectiveTopupCapMicroUsdc(undefined), DEFAULT_MAX_TOPUP_MICRO_USDC);
    assert.equal(effectiveTopupCapMicroUsdc(500_000_000n), DEFAULT_MAX_TOPUP_MICRO_USDC);
    assert.equal(effectiveTopupCapMicroUsdc(25_000_000n), 25_000_000n);
    assert.equal(effectiveTopupCapMicroUsdc("10000000"), 10_000_000n);
    assert.equal(effectiveTopupCapMicroUsdc(0n), null);
    assert.equal(effectiveTopupCapMicroUsdc("-1"), null);
    assert.equal(effectiveTopupCapMicroUsdc(12.34 as unknown as bigint), null);
  });
});

describe("Token Kiosk adapter + x402 security guards", () => {
  let kiosk: Awaited<ReturnType<typeof startFakeTokenKiosk>>;
  let rail: Awaited<ReturnType<typeof startFakeRail>>;

  before(async () => {
    kiosk = await startFakeTokenKiosk();
    rail = await startFakeRail({ checkLive: true });
  });

  after(async () => {
    await kiosk.close();
    await rail.close();
  });

  test("quoteTopup returns all 4 lanes, picks Base USDC by default, and pays nothing", async () => {
    const out = await quoteTopup({ amountUsd: "5.00" }, { origin: kiosk.origin });
    assert.equal(out.status, "payment_required");
    assert.equal(out.paid, false);
    assert.equal(out.allLanes.length, 4);
    assert.equal(out.quote.network, "eip155:8453");
    assert.equal(out.quote.assetSymbol, "USDC");
    assert.equal(out.quote.transferMethod, "eip3009");
    assert.equal(out.quote.microUsdc, 5_000_000n);
    assert.equal(out.quote.payTo, KIOSK_PAY_TO);
  });

  test("quoteTopup selects Base USDT (permit2) or Arbitrum lanes when requested", async () => {
    const usdtBase = await quoteTopup({ amountUsd: "5", network: "base", assetSymbol: "USDT" }, { origin: kiosk.origin });
    assert.equal(usdtBase.status, "payment_required");
    assert.equal(usdtBase.quote.network, "eip155:8453");
    assert.equal(usdtBase.quote.assetSymbol, "USDT");
    assert.equal(usdtBase.quote.transferMethod, "permit2");

    const usdcArb = await quoteTopup({ amountUsd: "5", network: "arbitrum", assetSymbol: "USDC" }, { origin: kiosk.origin });
    assert.equal(usdcArb.status, "payment_required");
    assert.equal(usdcArb.quote.network, "eip155:42161");
    assert.equal(usdcArb.quote.assetSymbol, "USDC");
  });

  test("cap and confirmation enforcement refuse before paying", async () => {
    const capBlocked = await topupBalance(
      { amountUsd: "10.00" },
      { origin: kiosk.origin, confirmUsd: "10.00", maxTopupMicroUsdc: 5_000_000n, paymentSignature: "ignored" }
    );
    assert.equal(capBlocked.status, "price_above_cap");
    assert.equal(capBlocked.paid, false);

    const invalidCap = await topupBalance(
      { amountUsd: "5.00" },
      { origin: kiosk.origin, confirmUsd: "5.00", maxTopupMicroUsdc: 0n, paymentSignature: "ignored" }
    );
    assert.equal(invalidCap.status, "invalid_cap");
    assert.equal(invalidCap.paid, false);

    const lowConfirm = await topupBalance(
      { amountUsd: "5.00" },
      { origin: kiosk.origin, confirmUsd: "4.99", paymentSignature: "ignored" }
    );
    assert.equal(lowConfirm.status, "price_not_confirmed");
    assert.equal(lowConfirm.paid, false);
  });

  test("checkSignedTopupPayment and guardedTopupFetchFor enforce eip3009, permit2, MPP, dual headers, off-origin, and redirects", async () => {
    const quoteRes = await quoteTopup({ amountUsd: "5.00" }, { origin: kiosk.origin });
    assert.equal(quoteRes.status, "payment_required");
    const quote = quoteRes.quote;

    const validEip = fakeEip3009Header("5000000", quote.network, quote.payTo, quote.asset);
    assert.equal(checkSignedTopupPayment(validEip, quote).ok, true);
    const badAmountEip = fakeEip3009Header("9000000", quote.network, quote.payTo, quote.asset);
    assert.equal(checkSignedTopupPayment(badAmountEip, quote).ok, false);

    const usdtQuoteRes = await quoteTopup({ amountUsd: "5.00", assetSymbol: "USDT" }, { origin: kiosk.origin });
    assert.equal(usdtQuoteRes.status, "payment_required");
    const usdtQuote: TopupQuote = usdtQuoteRes.quote;
    const validP2 = fakePermit2Header("5000000", usdtQuote.network, usdtQuote.payTo, usdtQuote.asset);
    assert.equal(checkSignedTopupPayment(validP2, usdtQuote).ok, true);
    const badPayeeP2 = fakePermit2Header("5000000", usdtQuote.network, ADDR.listed, usdtQuote.asset);
    assert.equal(checkSignedTopupPayment(badPayeeP2, usdtQuote).ok, false);

    const guard = guardedTopupFetchFor(kiosk.origin, quote);
    await assert.rejects(() => guard.fetch("https://evil.example/v1/topup", { method: "POST" }), /not .*\/v1\/topup/);
    await assert.rejects(
      () => guard.fetch(kiosk.origin + "/v1/topup", { method: "POST", headers: { Authorization: "Payment mpp-token" } }),
      new RegExp(MPP_REFUSED)
    );
    await assert.rejects(
      () =>
        guard.fetch(kiosk.origin + "/v1/topup", {
          method: "POST",
          headers: { "X-Payment": validEip, "PAYMENT-SIGNATURE": validEip },
        }),
      new RegExp(QUOTE_CHANGED)
    );
    await assert.rejects(
      () => guard.fetch(kiosk.origin + "/v1/topup", { method: "POST", headers: { "X-Payment": badAmountEip } }),
      new RegExp(QUOTE_CHANGED)
    );

    const stripped402 = await guard.fetch(kiosk.origin + "/v1/topup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"amount":5}',
    });
    assert.equal(stripped402.status, 402);
    assert.equal(stripped402.headers.get("www-authenticate"), null);
  });

  test("guardedTopupFetchFor rejects mid-flight quote drift and 3xx redirects", async () => {
    kiosk.state.nextTopupBehavior = "price_drift_on_second";
    kiosk.state.topupProbes = 0;
    const out = await topupBalance(
      { amountUsd: "5.00" },
      {
        origin: kiosk.origin,
        confirmUsd: "5.00",
        payer: (guardedFetch) => async (url, init) => guardedFetch(url, init),
      }
    );
    assert.equal(out.status, "quote_changed");
    assert.equal(out.paid, false);

    kiosk.state.nextTopupBehavior = "redirect_on_paid";
    const sig = fakeEip3009Header("5000000", "eip155:8453", KIOSK_PAY_TO, TOKEN_KIOSK_LANES[0].asset);
    const redirOut = await topupBalance(
      { amountUsd: "5.00" },
      { origin: kiosk.origin, confirmUsd: "5.00", paymentSignature: sig }
    );
    assert.equal(redirOut.status, "unknown");
    assert.equal(redirOut.paid, "unknown");
    assert.match(redirOut.message, new RegExp(MAY_BE_TAKEN));
  });

  test("topupBalance succeeds via caller-signed paymentSignature and via payer factory with exact bigint balances", async () => {
    const startBal = kiosk.state.balanceMicroUsdc;
    const sig = fakeEip3009Header("5000000", "eip155:8453", KIOSK_PAY_TO, TOKEN_KIOSK_LANES[0].asset);
    const paid1 = await topupBalance(
      { amountUsd: "5.00" },
      { origin: kiosk.origin, confirmUsd: "5.00", paymentSignature: sig }
    );
    assert.equal(paid1.status, "topped_up");
    assert.equal(paid1.paid, true);
    assert.equal(paid1.creditedMicroUsdc, 5_000_000n);
    assert.equal(paid1.balanceMicroUsdc, startBal + 5_000_000n);
    assert.equal(paid1.creditedUsdFormatted, "$5.00");

    const paid2 = await topupBalance(
      { amountUsd: "2.50", network: "arbitrum", assetSymbol: "USDT" },
      {
        origin: kiosk.origin,
        confirmUsd: "2.50",
        payer: (guardedFetch, q) => async (url, init) => {
          const first = await guardedFetch(url, init);
          assert.equal(first.status, 402);
          const p2Sig = fakePermit2Header(q.atomic, q.network, q.payTo, q.asset);
          return guardedFetch(url, {
            ...init,
            headers: { ...(init?.headers as Record<string, string>), "X-Payment": p2Sig },
          });
        },
      }
    );
    assert.equal(paid2.status, "topped_up");
    assert.equal(paid2.paid, true);
    assert.equal(paid2.creditedMicroUsdc, 2_500_000n);
    assert.equal(paid2.balanceMicroUsdc, startBal + 7_500_000n);
  });

  test("post-send HTTP 500 reports paid: 'unknown' and MAY_BE_TAKEN", async () => {
    kiosk.state.nextTopupBehavior = "500_on_paid";
    const sig = fakeEip3009Header("5000000", "eip155:8453", KIOSK_PAY_TO, TOKEN_KIOSK_LANES[0].asset);
    const out = await topupBalance(
      { amountUsd: "5.00" },
      { origin: kiosk.origin, confirmUsd: "5.00", paymentSignature: sig }
    );
    assert.equal(out.status, "unknown");
    assert.equal(out.paid, "unknown");
    assert.match(out.message, new RegExp(MAY_BE_TAKEN));
  });

  test("composed Genesis402 pre-payment payee check blocks sanctioned payTo, holds review, and allows pass", async () => {
    const savedPayTo = kiosk.state.payTo;
    try {
      kiosk.state.payTo = ADDR.listed;
      const blocked = await topupBalance(
        { amountUsd: "5.00" },
        {
          origin: kiosk.origin,
          confirmUsd: "5.00",
          paymentSignature: fakeEip3009Header("5000000", "eip155:8453", ADDR.listed, TOKEN_KIOSK_LANES[0].asset),
          checkPayee: {
            enabled: true,
            genesisOrigin: rail.origin,
            genesisPayer: fakePayer([]),
            genesisConfirmUsd: 0.01,
          },
        }
      );
      assert.equal(blocked.status, "payee_blocked");
      assert.equal(blocked.paid, false);

      kiosk.state.payTo = ADDR.medium;
      const reviewed = await topupBalance(
        { amountUsd: "5.00" },
        {
          origin: kiosk.origin,
          confirmUsd: "5.00",
          paymentSignature: fakeEip3009Header("5000000", "eip155:8453", ADDR.medium, TOKEN_KIOSK_LANES[0].asset),
          checkPayee: {
            enabled: true,
            genesisOrigin: rail.origin,
            genesisPayer: fakePayer([]),
            genesisConfirmUsd: 0.01,
          },
        }
      );
      assert.equal(reviewed.status, "payee_review");
      assert.equal(reviewed.paid, false);

      kiosk.state.payTo = ADDR.clean;
      const passed = await topupBalance(
        { amountUsd: "5.00" },
        {
          origin: kiosk.origin,
          confirmUsd: "5.00",
          paymentSignature: fakeEip3009Header("5000000", "eip155:8453", ADDR.clean, TOKEN_KIOSK_LANES[0].asset),
          checkPayee: {
            enabled: true,
            genesisOrigin: rail.origin,
            genesisPayer: fakePayer([]),
            genesisConfirmUsd: 0.01,
          },
        }
      );
      assert.equal(passed.status, "topped_up");
      assert.equal(passed.paid, true);
      assert.equal(passed.payeeCheck?.status, "checked");
    } finally {
      kiosk.state.payTo = savedPayTo;
    }
  });

  test("health, models, pricings, balance, usage, topups, SIWE key creation, chatCompletion, and body cap", async () => {
    const adapter = createTokenKioskAdapter({ origin: kiosk.origin, bearerToken: "sk-test-token" });

    const h = await adapter.checkHealth();
    assert.equal(h.ok, true);
    if (h.ok) assert.equal(h.status, "ok");

    const models = await adapter.listModels({ brand: "genesis402" });
    assert.equal(models.ok, true);
    if (models.ok) assert.equal(models.count, 1);

    const pricings = await adapter.listPricings();
    assert.equal(pricings.ok, true);

    const bal = await adapter.getBalance(TEST_WALLET);
    assert.equal(bal.ok, true);
    if (bal.ok) assert.equal(bal.availableMicroUsdc, kiosk.state.balanceMicroUsdc);

    const usage = await adapter.getUsage(TEST_WALLET);
    assert.equal(usage.ok, true);

    const topups = await adapter.getTopups(TEST_WALLET);
    assert.equal(topups.ok, true);

    const nonceRes = await adapter.getAuthNonce();
    assert.equal(nonceRes.ok, true);
    if (nonceRes.ok) {
      const msg = adapter.buildSiweMessage({ address: TEST_WALLET, nonce: nonceRes.nonce });
      assert.match(msg, /Chain ID: 8453/);
      const keyRes = await adapter.createApiKey({ message: msg, signature: "0x" + "aa".repeat(65), label: "bench" });
      assert.equal(keyRes.ok, true);
    }

    kiosk.state.chatStatus = 200;
    const okChat = await adapter.chatCompletion({
      model: "deepseek-v4.1-flash-1214",
      messages: [{ role: "user", content: "ping" }],
    });
    assert.equal(okChat.status, "ok");
    if (okChat.status === "ok") {
      assert.equal(okChat.routing.routedModel, "deepseek-v4.1-flash-1214");
      assert.equal(okChat.routing.routerTier, "fast");
    }

    kiosk.state.chatStatus = 402;
    const lowChat = await adapter.chatCompletion({
      model: "deepseek-v4.1-flash-1214",
      messages: [{ role: "user", content: "ping" }],
    });
    assert.equal(lowChat.status, "insufficient_balance");
    if (lowChat.status === "insufficient_balance") {
      assert.equal(lowChat.topupEndpoint, kiosk.origin + "/v1/topup");
    }

    kiosk.state.chatStatus = 429;
    const rlChat = await adapter.chatCompletion({
      model: "deepseek-v4.1-flash-1214",
      messages: [{ role: "user", content: "ping" }],
    });
    assert.equal(rlChat.status, "rate_limited");

    kiosk.state.chatStatus = 401;
    const unauthChat = await adapter.chatCompletion({
      model: "deepseek-v4.1-flash-1214",
      messages: [{ role: "user", content: "ping" }],
    });
    assert.equal(unauthChat.status, "unauthorized");

    kiosk.state.nextTopupBehavior = "oversized";
    const bigModels = await listModels({ origin: kiosk.origin });
    assert.equal(bigModels.ok, false);

    kiosk.state.nextTopupBehavior = "oversized";
    const bigTopup = await quoteTopup({ amountUsd: "5.00" }, { origin: kiosk.origin });
    assert.equal(bigTopup.status, "error");
    assert.match(bigTopup.message, /size limit/);
  });

  test("standalone helpers validate bad wallet and bad origin cleanly", async () => {
    const badBal = await getBalance("not-an-address");
    assert.equal(badBal.ok, false);
    const badOrigin = await checkHealth({ origin: "http://example.com" });
    assert.equal(badOrigin.ok, false);
    const badUsage = await getUsage(TEST_WALLET, { origin: kiosk.origin });
    assert.equal(badUsage.ok, false);
    const badTopups = await getTopups(TEST_WALLET, { origin: kiosk.origin });
    assert.equal(badTopups.ok, false);
    const badChat = await chatCompletion({ model: "x", messages: [{ role: "user", content: "hi" }] }, { origin: kiosk.origin });
    assert.equal(badChat.status, "unauthorized");
    assert.equal((await getAuthNonce({ origin: kiosk.origin })).ok, true);
    assert.equal((await listPricings({ origin: kiosk.origin })).ok, true);
    assert.equal((await createApiKey({ message: "m", signature: "s" }, { origin: kiosk.origin })).ok, true);
    assert.equal(typeof buildSiweMessage({ address: TEST_WALLET, nonce: "12345678" }), "string");
    assert.equal(typeof PAY_TO, "string");
  });

  test("chatCompletion rejects stream: true locally without spending credits", async () => {
    const res = await chatCompletion(
      { model: "deepseek-v4.1-flash-1214", messages: [{ role: "user", content: "hi" }], stream: true },
      { origin: kiosk.origin, bearerToken: "sk-test-token" }
    );
    assert.equal(res.status, "error");
    assert.match(res.message, /Streaming/);
  });

  test("topupBalance returns paid: 'unknown' if paid response stream aborts mid-read", async () => {
    const quoteRes = await quoteTopup({ amountUsd: "5.00" }, { origin: kiosk.origin });
    assert.equal(quoteRes.status, "payment_required");
    const quote = quoteRes.quote;
    const sig = fakeEip3009Header("5000000", quote.network, quote.payTo, quote.asset);

    const abortingFetch: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      if (req.headers.get("x-payment")) {
        const stream = new ReadableStream({
          start(controller) {
            controller.error(new Error("socket closed mid-body"));
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "application/json" } });
      }
      return fetch(input, init);
    };

    const out = await topupBalance(
      { amountUsd: "5.00" },
      { origin: kiosk.origin, confirmUsd: "5.00", paymentSignature: sig, fetch: abortingFetch }
    );
    assert.equal(out.status, "unknown");
    assert.equal(out.paid, "unknown");
    assert.match(out.message, new RegExp(MAY_BE_TAKEN));
  });

  test("guardedTopupFetchFor bounds 402 body fallback and allows header-only 402 when header decodes", async () => {
    const quoteRes = await quoteTopup({ amountUsd: "5.00" }, { origin: kiosk.origin });
    assert.equal(quoteRes.status, "payment_required");
    const quote = quoteRes.quote;

    const oversizedBodyNoHeaderFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ pad: "x".repeat(300_000) }), {
        status: 402,
        headers: { "content-type": "application/json" },
      });

    const guard1 = guardedTopupFetchFor(kiosk.origin, quote, oversizedBodyNoHeaderFetch);
    await assert.rejects(() => guard1.fetch(kiosk.origin + "/v1/topup", { method: "POST" }), new RegExp(QUOTE_CHANGED));

    const headerChallenge = b64({
      x402Version: 2,
      accepts: [
        {
          scheme: "exact",
          network: quote.network,
          asset: quote.asset,
          amount: quote.atomic,
          payTo: quote.payTo,
        },
      ],
    });
    const headerWithOversizedBodyFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ pad: "x".repeat(300_000) }), {
        status: 402,
        headers: { "content-type": "application/json", "payment-required": headerChallenge },
      });

    const guard2 = guardedTopupFetchFor(kiosk.origin, quote, headerWithOversizedBodyFetch);
    const res2 = await guard2.fetch(kiosk.origin + "/v1/topup", { method: "POST" });
    assert.equal(res2.status, 402);
    assert.equal(guard2.tripped, null);
  });
});
