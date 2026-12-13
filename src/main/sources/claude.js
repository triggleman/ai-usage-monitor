// Claude plan limits through Claude Code's own sign-in.
// Claude Code keeps an OAuth sign-in in ~/.claude/.credentials.json and reads plan usage from
// GET https://api.anthropic.com/api/oauth/usage. Headroom only reads that file; it never refreshes
// or rewrites Claude Code's sign-in.
const fs = require("fs/promises"),
  path = require("path"),
  os = require("os");

const ENDPOINT = process.env.HEADROOM_CLAUDE_USAGE_URL || "https://api.anthropic.com/api/oauth/usage";

function credentialsPath() {
  const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude");
  return path.join(dir, ".credentials.json");
}

async function readCredentials() {
  let raw;
  try {
    raw = await fs.readFile(credentialsPath(), "utf8");
  } catch {
    return null;
  }
  try {
    const o = JSON.parse(raw).claudeAiOauth;
    if (!o?.accessToken) return null;
    return { token: o.accessToken, expiresAt: o.expiresAt || 0, plan: o.subscriptionType || null };
  } catch {
    return null;
  }
}

const pct = (v) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(100, v)) : null);

// Shared by the Claude Code path and the claude.ai web path (same JSON shape).
function normalizeClaudeUsage(j) {
  const windows = [];
  const add = (id, label, w) => {
    const used = pct(w?.utilization);
    if (used !== null) windows.push({ id, label, used, resetsAt: w.resets_at || null });
  };
  add("session", "Session", j?.five_hour);
  add("week", "Weekly", j?.seven_day);
  add("week_opus", "Weekly · Opus", j?.seven_day_opus);
  add("week_sonnet", "Weekly · Sonnet", j?.seven_day_sonnet);
  return windows;
}

async function fetchClaude({ fetchImpl = fetch } = {}) {
  const creds = await readCredentials();
  if (!creds) return { state: "absent", message: "Claude Code isn't signed in on this PC" };
  if (creds.expiresAt && creds.expiresAt < Date.now())
    return { state: "expired", message: "Claude Code sign-in expired. Run claude once to refresh it." };
  const res = await fetchImpl(ENDPOINT, {
    headers: {
      Authorization: `Bearer ${creds.token}`,
      "anthropic-beta": "oauth-2025-04-20",
      "User-Agent": "Headroom",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 401 || res.status === 403)
    return { state: "expired", message: "Claude Code sign-in expired. Run claude once to refresh it." };
  if (!res.ok) return { state: "error", message: `Claude usage returned ${res.status}` };
  const windows = normalizeClaudeUsage(await res.json());
  if (!windows.length) return { state: "error", message: "Claude usage had no limits in it" };
  return { state: "ok", via: "Claude Code", plan: creds.plan, windows };
}

module.exports = { fetchClaude, normalizeClaudeUsage, readCredentials, credentialsPath };
