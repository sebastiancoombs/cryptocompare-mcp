import { Hono } from "hono";
import { paymentMiddleware } from "x402-hono";
import { paidCallsCapture, mountPaidCallsAdmin } from "./paid-calls.js";
import { createFacilitatorConfig } from "@coinbase/x402";
import { fetchCCMultiPrice, fetchCCOhlcv, fetchCCPrice } from "./fetcher.js";
import { mcpHandler, mcpInfoHandler } from "./mcp.js";

import agentCard from "./static/.well-known/agent-card.json" with { type: "json" };
import mcpManifest from "./static/.well-known/mcp.json" with { type: "json" };
import aiPlugin from "./static/.well-known/ai-plugin.json" with { type: "json" };
import openapiYaml from "./static/openapi.yaml";
import agentDiscoveryHtml from "./static/agent-discovery.html";

const PAY_TO = process.env.PAY_TO_ADDRESS;
const NETWORK = process.env.X402_NETWORK || "base";
const FACILITATOR_URL = process.env.X402_FACILITATOR_URL;
const CDP_API_KEY_ID = process.env.CDP_API_KEY_ID;
const CDP_API_KEY_SECRET = process.env.CDP_API_KEY_SECRET;

const FACILITATOR =
  CDP_API_KEY_ID && CDP_API_KEY_SECRET
    ? createFacilitatorConfig(CDP_API_KEY_ID, CDP_API_KEY_SECRET)
    : FACILITATOR_URL
    ? { url: FACILITATOR_URL }
    : undefined;

const SERVICE_SLUG = "cryptocompare-mcp";
const PRICE_BY_PATH = {
  "/v1/price": 5000,
  "/v1/multi_price": 5000,
  "/v1/ohlcv": 20000,
};

const app = new Hono();

app.get("/healthz", (c) =>
  c.json({
    ok: true,
    service: "cryptocompare-mcp",
    sources: ["CryptoCompare min-api"],
  })
);

// Discovery surfaces — UNPAID. Mounted before the paywall.
app.get("/.well-known/agent-card.json", (c) => c.json(agentCard));
app.get("/.well-known/mcp.json", (c) => c.json(mcpManifest));
app.get("/.well-known/ai-plugin.json", (c) => c.json(aiPlugin));
app.get("/openapi.yaml", (c) =>
  c.text(openapiYaml, 200, { "content-type": "application/yaml" })
);
app.get("/agent-discovery", (c) => c.html(agentDiscoveryHtml));

// MCP transport — unpaid (catalog discovery).
app.get("/mcp", mcpInfoHandler);
app.post("/mcp", mcpHandler);

app.get("/", (c) =>
  c.json({
    service: "cryptocompare-mcp",
    version: "0.1.0",
    description: "Pay-per-call MCP for CryptoCompare's multi-exchange crypto market API (single + multi prices, OHLCV history, exchange directory \u2014 no API key on free tier basics). USDC on Base via x402.",
    source: { name: "CryptoCompare min-api", url: "https://www.cryptocompare.com/api", docs: "https://min-api.cryptocompare.com/documentation" },
    endpoints: {
      "POST /v1/price": { price: "$0.005", network: NETWORK, source: "CryptoCompare min-api" },
      "POST /v1/multi_price": { price: "$0.005", network: NETWORK, source: "CryptoCompare min-api" },
      "POST /v1/ohlcv": { price: "$0.02", network: NETWORK, source: "CryptoCompare min-api" }
    },
    pay_to: PAY_TO || null,
    repo: "https://github.com/sebastiancoombs/cryptocompare-mcp",
  })
);

if (PAY_TO) {
  app.use(
    paymentMiddleware(
      PAY_TO,
      {
        "POST /v1/price": {
          price: "$0.005",
          network: NETWORK,
          config: {
            description: "Single crypto price (e.g., BTC\u2192USD) via CryptoCompare /price. $0.005.",
            discoverable: true,
            inputSchema: {
              bodyType: "json",
              bodyFields: {
              fsym: { type: "string", description: "Source symbol", example: "BTC" },
              tsyms: { type: "string", description: "Comma-separated target symbols", example: "USD,EUR,JPY" },
              exchange: { type: "string", description: "Specific exchange (optional)", example: "Coinbase" },
              },
            },
          },
        },
        "POST /v1/multi_price": {
          price: "$0.005",
          network: NETWORK,
          config: {
            description: "Multi-symbol prices via CryptoCompare /pricemultifull (price + 24h change + volume). $0.005.",
            discoverable: true,
            inputSchema: {
              bodyType: "json",
              bodyFields: {
              fsyms: { type: "string", description: "Comma-separated source symbols", example: "BTC,ETH,SOL" },
              tsyms: { type: "string", description: "Comma-separated target symbols", example: "USD" },
              },
            },
          },
        },
        "POST /v1/ohlcv": {
          price: "$0.02",
          network: NETWORK,
          config: {
            description: "Historical OHLCV bars (daily/hourly/minute) via CryptoCompare /v2/histo*. $0.02.",
            discoverable: true,
            inputSchema: {
              bodyType: "json",
              bodyFields: {
              fsym: { type: "string", description: "Source symbol", example: "BTC" },
              tsym: { type: "string", description: "Target symbol", example: "USD" },
              bucket: { type: "string", description: "Bar size (day, hour, minute)", example: "hour" },
              limit: { type: "integer", description: "Number of bars (1\u20132000)", example: 168 },
              exchange: { type: "string", description: "Exchange (optional, default CCCAGG)", example: "Coinbase" },
              },
            },
          },
        },
      },
      FACILITATOR
    )
  );
  app.use(paidCallsCapture({ service: SERVICE_SLUG, priceByPath: PRICE_BY_PATH }));
  console.log(
    `[startup] facilitator=${
      CDP_API_KEY_ID && CDP_API_KEY_SECRET
        ? "coinbase-cdp"
        : FACILITATOR_URL || "x402.org-default"
    }`
  );
} else {
  console.warn("[startup] PAY_TO_ADDRESS not set — running in UNPAID mode.");
}

app.post("/v1/price", async (c) => {
  let body;
  try { body = await c.req.json(); } catch { body = {}; }
  const { fsym, tsyms, exchange } = body || {};
  try {
    const out = await fetchCCPrice({ fsym, tsyms, exchange });
    return c.json(out);
  } catch (err) {
    const status = err.status || 500;
    return c.json({ error: "fetchCCPrice_failed", message: String(err.message || err) }, status);
  }
});

app.post("/v1/multi_price", async (c) => {
  let body;
  try { body = await c.req.json(); } catch { body = {}; }
  const { fsyms, tsyms } = body || {};
  try {
    const out = await fetchCCMultiPrice({ fsyms, tsyms });
    return c.json(out);
  } catch (err) {
    const status = err.status || 500;
    return c.json({ error: "fetchCCMultiPrice_failed", message: String(err.message || err) }, status);
  }
});

app.post("/v1/ohlcv", async (c) => {
  let body;
  try { body = await c.req.json(); } catch { body = {}; }
  const { fsym, tsym, bucket, limit, exchange } = body || {};
  try {
    const out = await fetchCCOhlcv({ fsym, tsym, bucket, limit, exchange });
    return c.json(out);
  } catch (err) {
    const status = err.status || 500;
    return c.json({ error: "fetchCCOhlcv_failed", message: String(err.message || err) }, status);
  }
});

mountPaidCallsAdmin(app);

export { app };
