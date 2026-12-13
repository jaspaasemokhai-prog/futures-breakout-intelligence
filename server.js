const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = process.env.PORT || 3000;
const BYBIT_HOSTS = ["https://api.bybit.com", "https://api.bytick.com"];
const CATEGORY = "linear"; // USDT perpetual contracts

const routes = new Set([
  "/api/exchangeInfo",
  "/api/ticker24hr",
  "/api/klines",
  "/api/openInterest",
  "/api/openInterestHist",
  "/api/fundingRate",
  "/api/longShortRatio"
]);

function requestJson(url, timeout = 15000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {
      headers: {
        "User-Agent": "FuturesBreakoutIntelligence/2.0",
        "Accept": "application/json"
      }
    }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => body += chunk);
      res.on("end", () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`Bybit HTTP ${res.statusCode}: ${body.slice(0, 240)}`));
        }
        let json;
        try { json = JSON.parse(body); }
        catch { return reject(new Error("Bybit returned invalid JSON")); }

        if (json.retCode !== 0) {
          return reject(new Error(`Bybit API ${json.retCode}: ${json.retMsg || "Unknown API error"}`));
        }
        resolve(json.result || {});
      });
    });
    req.setTimeout(timeout, () => req.destroy(new Error("Bybit request timed out")));
    req.on("error", reject);
  });
}

async function bybit(pathname, params) {
  const query = new URLSearchParams(params);
  let lastError;
  for (const host of BYBIT_HOSTS) {
    try {
      return await requestJson(`${host}${pathname}?${query.toString()}`);
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error("All Bybit API hosts failed");
}

function number(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function toBinanceKline(row) {
  // Bybit kline: [startTime, open, high, low, close, volume, turnover]
  const start = number(row[0]);
  const intervalMs = 60_000; // close-time is informational for the existing UI
  return [
    start, row[1], row[2], row[3], row[4], row[5],
    start + intervalMs - 1, row[6], 0, row[5], row[6], "0"
  ];
}

function mapTicker(t) {
  const last = number(t.lastPrice);
  const previous = number(t.prevPrice24h);
  const change = previous ? ((last - previous) / previous) * 100 : number(t.price24hPcnt) * 100;
  return {
    symbol: t.symbol,
    priceChange: String(last - previous),
    priceChangePercent: String(change),
    weightedAvgPrice: t.lastPrice,
    prevClosePrice: t.prevPrice24h,
    lastPrice: t.lastPrice,
    lastQty: "0",
    bidPrice: t.bid1Price,
    bidQty: t.bid1Size,
    askPrice: t.ask1Price,
    askQty: t.ask1Size,
    openPrice: t.prevPrice24h,
    highPrice: t.highPrice24h,
    lowPrice: t.lowPrice24h,
    volume: t.volume24h,
    quoteVolume: t.turnover24h,
    openTime: 0,
    closeTime: Date.now(),
    firstId: 0,
    lastId: 0,
    count: 0,
    markPrice: t.markPrice,
    indexPrice: t.indexPrice,
    openInterest: t.openInterest,
    fundingRate: t.fundingRate
  };
}

async function getData(route, query) {
  const symbol = query.get("symbol") || "";
  const limit = String(Math.min(Math.max(Number(query.get("limit") || 200), 1), 1000));

  if (route === "/api/ticker24hr") {
    const result = await bybit("/v5/market/tickers", { category: CATEGORY, ...(symbol ? { symbol } : {}) });
    return (result.list || []).map(mapTicker);
  }

  if (route === "/api/exchangeInfo") {
    const result = await bybit("/v5/market/instruments-info", {
      category: CATEGORY, limit: "1000", status: "Trading"
    });
    const symbols = (result.list || [])
      .filter(x => x.quoteCoin === "USDT" && x.contractType === "LinearPerpetual")
      .map(x => ({
        symbol: x.symbol,
        status: x.status === "Trading" ? "TRADING" : x.status,
        baseAsset: x.baseCoin,
        quoteAsset: x.quoteCoin,
        marginAsset: x.settleCoin,
        pricePrecision: 8,
        quantityPrecision: 8,
        contractType: "PERPETUAL",
        filters: [
          { filterType: "PRICE_FILTER", tickSize: x.priceFilter?.tickSize || "0.00000001" },
          { filterType: "LOT_SIZE", stepSize: x.lotSizeFilter?.qtyStep || "0.00000001",
            minQty: x.lotSizeFilter?.minOrderQty || "0" }
        ]
      }));
    return { timezone: "UTC", serverTime: Date.now(), exchangeFilters: [], symbols };
  }

  if (route === "/api/klines") {
    if (!symbol) throw new Error("symbol is required for klines");
    const intervalMap = { "1m":"1", "3m":"3", "5m":"5", "15m":"15", "30m":"30",
      "1h":"60", "2h":"120", "4h":"240", "6h":"360", "12h":"720",
      "1d":"D", "1w":"W", "1M":"M" };
    const requested = query.get("interval") || "1h";
    const interval = intervalMap[requested] || requested;
    const result = await bybit("/v5/market/kline", {
      category: CATEGORY, symbol, interval, limit
    });
    return (result.list || []).slice().reverse().map(toBinanceKline);
  }

  if (route === "/api/openInterest") {
    if (!symbol) throw new Error("symbol is required for open interest");
    const result = await bybit("/v5/market/open-interest", {
      category: CATEGORY, symbol, intervalTime: "5min", limit: "1"
    });
    const item = (result.list || [])[0] || {};
    return { openInterest: item.openInterest || "0", symbol, time: item.timestamp || String(Date.now()) };
  }

  if (route === "/api/openInterestHist") {
    if (!symbol) throw new Error("symbol is required for open-interest history");
    const periodMap = { "5m":"5min", "5min":"5min", "15m":"15min", "15min":"15min",
      "30m":"30min", "30min":"30min", "1h":"1h", "4h":"4h", "1d":"1d" };
    const period = periodMap[query.get("period") || "5min"] || "5min";
    const result = await bybit("/v5/market/open-interest", {
      category: CATEGORY, symbol, intervalTime: period, limit
    });
    return (result.list || []).map(x => ({
      symbol, sumOpenInterest: x.openInterest, sumOpenInterestValue: "0",
      timestamp: x.timestamp
    }));
  }

  if (route === "/api/fundingRate") {
    if (!symbol) {
      const result = await bybit("/v5/market/tickers", { category: CATEGORY });
      return (result.list || []).map(x => ({
        symbol: x.symbol, fundingRate: x.fundingRate || "0",
        fundingTime: x.nextFundingTime || String(Date.now())
      }));
    }
    const result = await bybit("/v5/market/funding/history", {
      category: CATEGORY, symbol, limit
    });
    return (result.list || []).map(x => ({
      symbol: x.symbol, fundingRate: x.fundingRate, fundingTime: x.fundingRateTimestamp
    }));
  }

  if (route === "/api/longShortRatio") {
    if (!symbol) throw new Error("symbol is required for long/short ratio");
    const periodMap = { "5m":"5min", "15m":"15min", "30m":"30min",
      "1h":"1h", "4h":"4h", "1d":"1d" };
    const period = periodMap[query.get("period") || "1h"] || "1h";
    const result = await bybit("/v5/market/account-ratio", {
      category: CATEGORY, symbol, period, limit
    });
    return (result.list || []).map(x => ({
      symbol, longShortRatio: x.buyRatio && x.sellRatio
        ? String(number(x.buyRatio) / Math.max(number(x.sellRatio), 1e-12)) : "0",
      longAccount: x.buyRatio, shortAccount: x.sellRatio, timestamp: x.timestamp
    }));
  }

  throw new Error("Unknown API route");
}

const mime = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json"
};

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://${req.headers.host || "localhost"}`);

  if (parsed.pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
    return res.end(JSON.stringify({ ok: true, service: "Futures Breakout Intelligence", marketData: "Bybit V5" }));
  }

  if (routes.has(parsed.pathname)) {
    const allowed = new Set(["symbol", "interval", "limit", "period"]);
    for (const key of parsed.searchParams.keys()) {
      if (!allowed.has(key)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: `Unsupported parameter: ${key}` }));
      }
    }
    try {
      const data = await getData(parsed.pathname, parsed.searchParams);
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify(data));
    } catch (err) {
      res.writeHead(502, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify({ error: "Unable to retrieve Bybit futures data", detail: err.message }));
    }
  }

  const pathname = parsed.pathname === "/" ? "/index.html" : decodeURIComponent(parsed.pathname);
  const publicDir = path.resolve(__dirname, "public");
  const file = path.resolve(publicDir, "." + pathname);
  if (!file.startsWith(publicDir + path.sep)) {
    res.writeHead(403);
    return res.end("Forbidden");
  }
  fs.readFile(file, (err, data) => {
    // Backward-compatible fallback: the repository currently has index.html
    // at its root rather than inside /public. Serve that file for the home page.
    if (err && (pathname === "/index.html" || pathname === "/")) {
      return fs.readFile(path.join(__dirname, "index.html"), (rootErr, rootData) => {
        if (rootErr) {
          res.writeHead(404, { "Content-Type": "text/plain" });
          return res.end("Not found: add index.html to the repository root or public/ folder");
        }
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        res.end(rootData);
      });
    }
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      return res.end("Not found");
    }
    res.writeHead(200, { "Content-Type": mime[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Futures Breakout Intelligence using Bybit V5 on port ${PORT}`);
});
