// Claude Code token usage from its local logs (~/.claude/projects/**/*.jsonl), with an estimate of
// what it would cost at API prices. Files are parsed once and cached by size + modified time.
const fs = require("fs/promises"),
  path = require("path"),
  os = require("os");
const { costOf } = require("../pricing");

const DAY = 86400000;
const cache = new Map(); // file -> { size, mtimeMs, records }

function projectsDir() {
  return path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects");
}

async function listLogs(dir, since, out = []) {
  let entries;
  try {
    entries = await fs.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await listLogs(p, since, out);
    else if (e.isFile() && e.name.endsWith(".jsonl")) {
      try {
        const st = await fs.stat(p);
        if (st.mtimeMs >= since) out.push({ p, size: st.size, mtimeMs: st.mtimeMs });
      } catch {}
    }
  }
  return out;
}

function parseLog(text) {
  const records = [];
  for (const line of text.split("\n")) {
    if (!line.includes('"usage"')) continue;
    let r;
    try {
      r = JSON.parse(line);
    } catch {
      continue;
    }
    const u = r?.message?.usage;
    if (r.type !== "assistant" || !u) continue;
    const at = Date.parse(r.timestamp);
    if (!Number.isFinite(at)) continue;
    const model = r.message.model || "unknown";
    if (model === "<synthetic>") continue;
    records.push({
      key: `${r.message.id || ""}:${r.requestId || ""}` || null,
      at,
      model,
      input: u.input_tokens || 0,
      output: u.output_tokens || 0,
      cacheWrite: u.cache_creation_input_tokens || 0,
      cacheRead: u.cache_read_input_tokens || 0,
      cost: costOf(model, u),
    });
  }
  return records;
}

const empty = () => ({ tokens: 0, input: 0, output: 0, cacheWrite: 0, cacheRead: 0, cost: 0, requests: 0 });

async function scanClaudeCode(now = Date.now()) {
  const dir = projectsDir();
  try {
    await fs.access(dir);
  } catch {
    return { state: "absent", message: "No Claude Code logs on this PC" };
  }
  const since = now - 30 * DAY;
  const files = await listLogs(dir, since);
  const seen = new Set(files.map((f) => f.p));
  for (const k of cache.keys()) if (!seen.has(k)) cache.delete(k);
  for (const f of files) {
    const c = cache.get(f.p);
    if (c && c.size === f.size && c.mtimeMs === f.mtimeMs) continue;
    try {
      cache.set(f.p, { size: f.size, mtimeMs: f.mtimeMs, records: parseLog(await fs.readFile(f.p, "utf8")) });
    } catch {}
  }
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const periods = { today: empty(), week: empty(), month: empty() };
  const models = {};
  const daily = {};
  const dedupe = new Set();
  let unpriced = 0;
  for (const { records } of cache.values())
    for (const r of records) {
      if (r.at < since) continue;
      if (r.key !== ":") {
        if (dedupe.has(r.key)) continue;
        dedupe.add(r.key);
      }
      const tokens = r.input + r.output + r.cacheWrite + r.cacheRead;
      const add = (p) => {
        p.tokens += tokens;
        p.input += r.input;
        p.output += r.output;
        p.cacheWrite += r.cacheWrite;
        p.cacheRead += r.cacheRead;
        p.cost += r.cost || 0;
        p.requests++;
      };
      add(periods.month);
      if (r.at >= now - 7 * DAY) add(periods.week);
      if (r.at >= midnight) {
        add(periods.today);
        const m = (models[r.model] ??= { tokens: 0, cost: 0 });
        m.tokens += tokens;
        m.cost += r.cost || 0;
      }
      const day = new Date(r.at).toISOString().slice(0, 10);
      daily[day] = (daily[day] || 0) + (r.cost || 0);
      if (r.cost === null) unpriced++;
    }
  return { state: "ok", ...periods, modelsToday: models, daily, unpriced };
}

module.exports = { scanClaudeCode, parseLog, projectsDir };
