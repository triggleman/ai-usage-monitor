const http = require("http"),
  crypto = require("crypto");
function startBridge(port = 17642, savedToken) {
  const token = savedToken || crypto.randomBytes(24).toString("hex"),
    data = {};
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    const origin = req.headers.origin;
    if (origin && /^chrome-extension:\/\/[a-p]{32}$/.test(origin))
      res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Headers", "authorization,content-type");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    const end = (n, o) => {
      res.statusCode = n;
      res.end(JSON.stringify(o));
    };
    if (req.method === "OPTIONS") return end(204, {});
    if (req.headers.authorization !== `Bearer ${token}`) return end(401, {});
    if (req.method === "GET" && req.url === "/ping") return end(200, { ok: true });
    if (req.method !== "POST" || req.url !== "/sync") return end(404, {});
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > 4096) req.destroy();
    });
    req.on("end", () => {
      try {
        const x = JSON.parse(body);
        if (!["gpt", "claude"].includes(x.provider)) return end(400, {});
        const clean = { at: Date.now(), metrics: {} };
        for (const k of x.provider === "claude" ? ["claude", "weekly"] : ["gpt", "gptWeekly"]) {
          const m = x.metrics?.[k];
          if (m && typeof m.percent === "number" && m.percent >= 0 && m.percent <= 100) {
            clean.metrics[k] = { percent: m.percent };
            if (typeof m.reset === "string" && Number.isFinite(Date.parse(m.reset)))
              clean.metrics[k].reset = new Date(m.reset).toISOString();
          }
        }
        if (
          x.provider === "gpt" &&
          Number.isInteger(x.visibleMessages) &&
          x.visibleMessages >= 0 &&
          x.visibleMessages <= 100000
        )
          clean.visibleMessages = x.visibleMessages;
        data[x.provider] = clean;
        end(200, { ok: true });
      } catch {
        end(400, {});
      }
    });
  });
  let error = "";
  server.on("error", (e) => (error = e.code));
  server.listen(port, "127.0.0.1");
  return { token, data, server, status: () => error };
}
module.exports = { startBridge };
