const http = require("http");
const https = require("https");
const fs = require("fs");
const path = require("path");
const { URL } = require("url");

const PORT = process.env.PORT || 3000;
const HOSTS = [
  "https://fapi.binance.com",
  "https://fapi1.binance.com",
  "https://fapi2.binance.com"
];
const routes = {
  "/api/exchangeInfo": "/fapi/v1/exchangeInfo",
  "/api/ticker24hr": "/fapi/v1/ticker/24hr",
  "/api/klines": "/fapi/v1/klines",
  "/api/openInterest": "/fapi/v1/openInterest",
  "/api/openInterestHist": "/futures/data/openInterestHist",
  "/api/fundingRate": "/fapi/v1/fundingRate",
  "/api/longShortRatio": "/futures/data/globalLongShortAccountRatio"
};
const allowedParams = new Set(["symbol","interval","limit","period"]);

function fetchJson(url, timeout=12000) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, {headers: {"User-Agent":"FuturesBreakoutIntelligence/1.0","Accept":"application/json"}}, res => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", chunk => body += chunk);
      res.on("end", () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return reject(new Error(`Binance returned HTTP ${res.statusCode}: ${body.slice(0,180)}`));
        }
        try { resolve(JSON.parse(body)); } catch { reject(new Error("Invalid JSON returned by market data source")); }
      });
    });
    req.setTimeout(timeout, () => req.destroy(new Error("Market data request timed out")));
    req.on("error", reject);
  });
}
async function proxy(apiPath, query) {
  let lastError;
  for (const host of HOSTS) {
    try { return await fetchJson(host + apiPath + query); }
    catch (e) { lastError = e; }
  }
  throw lastError || new Error("All Binance endpoints failed");
}
const mime = {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json"};
const server = http.createServer(async (req,res) => {
  const parsed = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (parsed.pathname === "/health") {
    res.writeHead(200, {"Content-Type":"application/json","Cache-Control":"no-store"});
    return res.end(JSON.stringify({ok:true,service:"Futures Breakout Intelligence"}));
  }
  if (routes[parsed.pathname]) {
    const params = new URLSearchParams();
    for (const [key,value] of parsed.searchParams) {
      if (!allowedParams.has(key)) {
        res.writeHead(400, {"Content-Type":"application/json"});
        return res.end(JSON.stringify({error:`Unsupported parameter: ${key}`}));
      }
      if (value.length > 40) {
        res.writeHead(400, {"Content-Type":"application/json"});
        return res.end(JSON.stringify({error:"Parameter too long"}));
      }
      params.set(key,value);
    }
    try {
      const data = await proxy(routes[parsed.pathname], params.toString() ? "?" + params.toString() : "");
      res.writeHead(200, {"Content-Type":"application/json","Cache-Control":"no-store"});
      return res.end(JSON.stringify(data));
    } catch (e) {
      res.writeHead(502, {"Content-Type":"application/json","Cache-Control":"no-store"});
      return res.end(JSON.stringify({error:"Unable to retrieve Binance futures data",detail:e.message}));
    }
  }
  let pathname = parsed.pathname === "/" ? "/index.html" : decodeURIComponent(parsed.pathname);
  const file = path.resolve(__dirname, "public", "." + pathname);
  if (!file.startsWith(path.resolve(__dirname, "public") + path.sep)) {
    res.writeHead(403); return res.end("Forbidden");
  }
  fs.readFile(file, (err,data) => {
    if (err) { res.writeHead(404, {"Content-Type":"text/plain"}); return res.end("Not found"); }
    res.writeHead(200, {"Content-Type":mime[path.extname(file)] || "application/octet-stream"});
    res.end(data);
  });
});
server.listen(PORT, "0.0.0.0", () => console.log(`Futures Breakout Intelligence running on port ${PORT}`));
