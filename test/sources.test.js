const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs"),
  os = require("os"),
  path = require("path");

const home = fs.mkdtempSync(path.join(os.tmpdir(), "headroom-test-"));
process.env.CLAUDE_CONFIG_DIR = path.join(home, ".claude");
process.env.CODEX_HOME = path.join(home, ".codex");

const { normalizeClaudeUsage, fetchClaude } = require("../src/main/sources/claude");
const { normalizeCodexUsage, fetchCodex } = require("../src/main/sources/codex");
const { parseLog, scanClaudeCode } = require("../src/main/sources/claudeCode");
const { anthropicSpend, openaiSpend, fetchSpend } = require("../src/main/sources/apiSpend");
const { costOf } = require("../src/main/pricing");
const place = require("../src/main/placement");

const reply = (status, body) => async (url, opts) => {
  reply.last = { url, opts };
  return { status, ok: status < 400, json: async () => body };
};

test("Claude usage JSON becomes session and weekly limits", () => {
  const w = normalizeClaudeUsage({
    five_hour: { utilization: 62.5, resets_at: "2026-12-13T03:00:00Z" },
    seven_day: { utilization: 28, resets_at: "2026-12-17T14:00:00Z" },
    seven_day_opus: null,
  });
  assert.deepEqual(
    w.map((x) => [x.id, x.label, x.used]),
    [
      ["session", "Session", 62.5],
      ["week", "Weekly", 28],
    ],
  );
  assert.equal(normalizeClaudeUsage({ five_hour: { utilization: 140 } })[0].used, 100);
});

test("Claude via Claude Code: missing, expired, ok, rejected", async () => {
  assert.equal((await fetchClaude()).state, "absent");
  fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true });
  const creds = path.join(process.env.CLAUDE_CONFIG_DIR, ".credentials.json");
  fs.writeFileSync(creds, JSON.stringify({ claudeAiOauth: { accessToken: "tok", expiresAt: Date.now() - 1000 } }));
  assert.equal((await fetchClaude()).state, "expired");
  fs.writeFileSync(
    creds,
    JSON.stringify({ claudeAiOauth: { accessToken: "tok", expiresAt: Date.now() + 3600e3, subscriptionType: "max" } }),
  );
  const ok = await fetchClaude({ fetchImpl: reply(200, { five_hour: { utilization: 10 }, seven_day: { utilization: 20 } }) });
  assert.equal(ok.state, "ok");
  assert.equal(ok.plan, "max");
  assert.equal(reply.last.opts.headers.Authorization, "Bearer tok");
  assert.equal(reply.last.opts.headers["anthropic-beta"], "oauth-2025-04-20");
  assert.equal((await fetchClaude({ fetchImpl: reply(401, {}) })).state, "expired");
});

test("Codex usage JSON: windows labelled by length, weekly in primary handled", () => {
  const now = Date.UTC(2026, 11, 12);
  const r = normalizeCodexUsage(
    {
      plan_type: "plus",
      rate_limit: {
        primary_window: { used_percent: 27, limit_window_seconds: 18000, reset_after_seconds: 3600 },
        secondary_window: { used_percent: 4, limit_window_seconds: 604800, reset_at: 1797400000 },
      },
    },
    now,
  );
  assert.equal(r.plan, "plus");
  assert.deepEqual(
    r.windows.map((w) => [w.id, w.label, w.used]),
    [
      ["session", "5-hour", 27],
      ["week", "Weekly", 4],
    ],
  );
  assert.equal(Date.parse(r.windows[0].resetsAt) - now, 3600e3);
  const onlyWeek = normalizeCodexUsage({ rate_limit: { primary_window: { used_percent: 9, limit_window_seconds: 604800 } } });
  assert.equal(onlyWeek.windows[0].label, "Weekly");
});

test("ChatGPT via Codex sign-in sends token and account id", async () => {
  assert.equal((await fetchCodex()).state, "absent");
  fs.mkdirSync(process.env.CODEX_HOME, { recursive: true });
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const jwt = `x.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.y`;
  fs.writeFileSync(path.join(process.env.CODEX_HOME, "auth.json"), JSON.stringify({ tokens: { access_token: jwt, account_id: "acc1" } }));
  const r = await fetchCodex({
    fetchImpl: reply(200, { rate_limit: { primary_window: { used_percent: 50, limit_window_seconds: 18000 } } }),
  });
  assert.equal(r.state, "ok");
  assert.equal(reply.last.opts.headers["ChatGPT-Account-Id"], "acc1");
});

test("Claude Code cost estimates use current prices", () => {
  // Opus 5.5: $4 in, $20 out, $5 5m-write, $0.20 read per million
  const c = costOf("claude-opus-5-5", {
    input_tokens: 1e6,
    output_tokens: 1e6,
    cache_creation_input_tokens: 1e6,
    cache_read_input_tokens: 1e6,
  });
  assert.equal(Math.round(c * 100) / 100, 4 + 20 + 5 + 0.2);
  assert.equal(costOf("claude-sonnet-5-5-20261101", { output_tokens: 1e6 }), 10);
  assert.equal(costOf("claude-haiku-5-5", { input_tokens: 2e5 }), 0.1); // over 100k prompt: $0.50/M
  assert.equal(costOf("mystery-model", { input_tokens: 5 }), null);
});

test("Claude Code logs: deduplicated, split into today / week / month", async () => {
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, "projects", "demo");
  fs.mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const line = (id, at, out) =>
    JSON.stringify({
      type: "assistant",
      timestamp: new Date(at).toISOString(),
      requestId: "r" + id,
      message: { id, model: "claude-sonnet-5-5", usage: { input_tokens: 1000, output_tokens: out } },
    });
  fs.writeFileSync(
    path.join(dir, "a.jsonl"),
    [line("m1", now, 500), line("m1", now, 500), line("m2", now - 3 * 86400e3, 100), "not json", line("m3", now - 20 * 86400e3, 50)].join("\n"),
  );
  assert.equal(parseLog(fs.readFileSync(path.join(dir, "a.jsonl"), "utf8")).length, 4);
  const r = await scanClaudeCode(now);
  assert.equal(r.state, "ok");
  assert.equal(r.today.requests, new Date(now).getHours() === 0 && new Date(now).getMinutes() < 1 ? r.today.requests : 1);
  assert.equal(r.week.requests, 2);
  assert.equal(r.month.requests, 3);
  assert.equal(r.month.tokens, 1500 + 1100 + 1050);
});

test("API spend: Anthropic cents, OpenAI dollars, paging, bad keys", async () => {
  const now = Date.UTC(2026, 11, 12, 15);
  let calls = 0;
  const anthropicFetch = async (url) => {
    calls++;
    const page2 = url.includes("page=p2");
    return {
      status: 200,
      ok: true,
      json: async () =>
        page2
          ? { data: [{ starting_at: "2026-12-12T00:00:00Z", results: [{ amount: "250" }] }], has_more: false }
          : { data: [{ starting_at: "2026-12-01T00:00:00Z", results: [{ amount: "1000.5" }, { amount: "99.5" }] }], has_more: true, next_page: "p2" },
    };
  };
  const a = await anthropicSpend("k", { now, fetchImpl: anthropicFetch });
  assert.equal(calls, 2);
  assert.equal(a.month, 13.5);
  assert.equal(a.today, 2.5);
  const o = await openaiSpend("k", {
    now,
    fetchImpl: reply(200, { data: [{ start_time: Date.UTC(2026, 11, 12) / 1000, results: [{ amount: { value: 1.25 } }] }], has_more: false }),
  });
  assert.deepEqual(o, { month: 1.25, today: 1.25 });
  assert.match(reply.last.url, /start_time=1796083200/);
  const bad = await fetchSpend({ anthropic: "x" }, { fetchImpl: reply(401, {}) });
  assert.equal(bad.anthropic.state, "expired");
  assert.equal(bad.openai.state, "absent");
});

test("Taskbar strip sits in the taskbar; card stays on screen", () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 },
    work = { x: 0, y: 0, width: 1920, height: 1032 };
  assert.deepEqual(place.stripBounds(bounds, work, 220, 300), { x: 220, y: 1032, width: 300, height: 48, floating: false });
  assert.equal(place.stripBounds(bounds, bounds, 220, 300).floating, true); // auto-hide taskbar
  assert.equal(place.stripBounds(bounds, work, 5000, 300).x, 1616);
  assert.deepEqual(place.cornerBounds(work, "bottom-right", { width: 320, height: 400 }), { x: 1588, y: 620, width: 320, height: 400 });
  assert.deepEqual(place.clampInto({ x: -50, y: 2000, width: 320, height: 400 }, work), { x: 0, y: 632, width: 320, height: 400 });
});
