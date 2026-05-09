// CryptoCompare min-api client. No API key on free tier basic endpoints.
// Docs: https://min-api.cryptocompare.com/documentation

const BASE = "https://min-api.cryptocompare.com/data";

async function callJson(url) {
  const res = await fetch(url, { headers: { accept: "application/json" } });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    const e = new Error(`CryptoCompare upstream ${res.status}: ${text.slice(0, 240)}`);
    e.status = 502;
    throw e;
  }
  return res.json();
}

export async function fetchCCPrice({ fsym, tsyms, exchange }) {
  if (!fsym || !tsyms) { const e = new Error("`fsym` and `tsyms` are required"); e.status = 400; throw e; }
  const params = new URLSearchParams({ fsym: String(fsym).toUpperCase(), tsyms: String(tsyms).toUpperCase() });
  if (exchange) params.set("e", String(exchange));
  const url = `${BASE}/price?${params}`;
  const data = await callJson(url);
  return { source: "cryptocompare.com", endpoint: "price", fsym, tsyms, data };
}

export async function fetchCCMultiPrice({ fsyms, tsyms }) {
  if (!fsyms || !tsyms) { const e = new Error("`fsyms` and `tsyms` are required"); e.status = 400; throw e; }
  const params = new URLSearchParams({ fsyms: String(fsyms).toUpperCase(), tsyms: String(tsyms).toUpperCase() });
  const url = `${BASE}/pricemultifull?${params}`;
  const data = await callJson(url);
  return { source: "cryptocompare.com", endpoint: "pricemultifull", fsyms, tsyms, data };
}

export async function fetchCCOhlcv({ fsym, tsym, bucket, limit, exchange }) {
  if (!fsym || !tsym) { const e = new Error("`fsym` and `tsym` are required"); e.status = 400; throw e; }
  const b = String(bucket || "hour").toLowerCase();
  const path = b === "minute" ? "v2/histominute" : b === "day" ? "v2/histoday" : "v2/histohour";
  const params = new URLSearchParams({
    fsym: String(fsym).toUpperCase(),
    tsym: String(tsym).toUpperCase(),
    limit: String(Math.max(1, Math.min(2000, Number(limit) || 168))),
  });
  if (exchange) params.set("e", String(exchange));
  const url = `${BASE}/${path}?${params}`;
  const data = await callJson(url);
  return { source: "cryptocompare.com", endpoint: path, fsym, tsym, bucket: b, data };
}
