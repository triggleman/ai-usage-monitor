// ChatGPT (Codex) plan limits through the Codex CLI's own sign-in.
// Codex keeps its ChatGPT sign-in in ~/.codex/auth.json and reads limits from
// GET https://chatgpt.com/backend-api/wham/usage. Headroom only reads that file.
const fs = require("fs/promises"),
  path = require("path"),
  os = require("os");

const ENDPOINT = process.env.HEADROOM_CODEX_USAGE_URL || "https://chatgpt.com/backend-api/wham/usage";

function authPath() {
  return path.join(process.env.CODEX_HOME || path.join(os.homedir(), ".codex"), "auth.json");
}

function jwtExpiry(token) {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    return payload.exp ? payload.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

async function readAuth() {
  try {
    const j = JSON.parse(await fs.readFile(authPath(), "utf8"));
    const t = j.tokens;
    if (!t?.access_token) return null;
    return { token: t.access_token, accountId: t.account_id || null, expiresAt: jwtExpiry(t.access_token) };
  } catch {
    return null;
  }
}

function windowLabel(seconds) {
  if (seconds === 18000) return "5-hour";
  if (seconds === 604800) return "Weekly";
  if (!seconds) return "Limit";
  return seconds % 86400 === 0 ? `${seconds / 86400}-day` : `${Math.round(seconds / 3600)}-hour`;
}

// Shared by the Codex path and the chatgpt.com web path.
function normalizeCodexUsage(j, now = Date.now()) {
  const rl = j?.rate_limit || j?.rateLimit || {};
  const windows = [];
  for (const [key, w] of [
    ["primary", rl.primary_window],
    ["secondary", rl.secondary_window],
  ]) {
    if (!w || typeof w.used_percent !== "number") continue;
    const seconds = w.limit_window_seconds;
    const resetsAt = w.reset_at
      ? new Date(w.reset_at * 1000).toISOString()
      : typeof w.reset_after_seconds === "number"
        ? new Date(now + w.reset_after_seconds * 1000).toISOString()
        : null;
    windows.push({
      id: seconds === 604800 ? "week" : seconds === 18000 ? "session" : key,
      label: windowLabel(seconds),
      used: Math.max(0, Math.min(100, w.used_percent)),
      resetsAt,
      seconds: seconds || 0,
    });
  }
  windows.sort((a, b) => a.seconds - b.seconds);
  return { plan: j?.plan_type || null, windows };
}

async function fetchCodex({ fetchImpl = fetch } = {}) {
  const auth = await readAuth();
  if (!auth) return { state: "absent", message: "Codex isn't signed in with ChatGPT on this PC" };
  if (auth.expiresAt && auth.expiresAt < Date.now())
    return { state: "expired", message: "Codex sign-in expired. Run codex once to refresh it." };
  const headers = {
    Authorization: `Bearer ${auth.token}`,
    "User-Agent": "codex-cli",
    Accept: "application/json",
  };
  if (auth.accountId) headers["ChatGPT-Account-Id"] = auth.accountId;
  const res = await fetchImpl(ENDPOINT, { headers, signal: AbortSignal.timeout(15000) });
  if (res.status === 401 || res.status === 403)
    return { state: "expired", message: "Codex sign-in expired. Run codex once to refresh it." };
  if (!res.ok) return { state: "error", message: `ChatGPT usage returned ${res.status}` };
  const { plan, windows } = normalizeCodexUsage(await res.json());
  if (!windows.length) return { state: "error", message: "ChatGPT usage had no limits in it" };
  return { state: "ok", via: "Codex", plan, windows };
}

module.exports = { fetchCodex, normalizeCodexUsage, readAuth, authPath };
