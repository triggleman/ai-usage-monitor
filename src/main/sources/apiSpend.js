// API spend this month from the official cost endpoints. Both need an *admin* key:
//  - Anthropic: GET /v1/organizations/cost_report (key starts with sk-ant-admin)
//  - OpenAI:    GET /v1/organization/costs        (admin key from platform settings)
const ANTHROPIC = process.env.HEADROOM_ANTHROPIC_API || "https://api.anthropic.com";
const OPENAI = process.env.HEADROOM_OPENAI_API || "https://api.openai.com";

const monthStart = (now) => {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
};
const todayStart = (now) => {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};

async function getJson(url, headers, fetchImpl) {
  const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(20000) });
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error("Key was rejected"), { auth: true });
  if (!res.ok) throw new Error(`Returned ${res.status}`);
  return res.json();
}

async function anthropicSpend(key, { now = Date.now(), fetchImpl = fetch } = {}) {
  const start = monthStart(now).toISOString();
  const headers = { "x-api-key": key, "anthropic-version": "2023-06-01", "User-Agent": "Headroom" };
  let page = null,
    month = 0,
    today = 0;
  for (let i = 0; i < 5; i++) {
    const q = new URLSearchParams({ starting_at: start, bucket_width: "1d", limit: "31" });
    if (page) q.set("page", page);
    const j = await getJson(`${ANTHROPIC}/v1/organizations/cost_report?${q}`, headers, fetchImpl);
    for (const b of j.data || []) {
      // Amounts are decimal strings in cents.
      const cents = (b.results || []).reduce((s, r) => s + (parseFloat(r.amount) || 0), 0);
      month += cents / 100;
      if (Date.parse(b.starting_at) >= todayStart(now)) today += cents / 100;
    }
    if (!j.has_more || !j.next_page) break;
    page = j.next_page;
  }
  return { month, today };
}

async function openaiSpend(key, { now = Date.now(), fetchImpl = fetch } = {}) {
  const start = Math.floor(monthStart(now).getTime() / 1000);
  const headers = { Authorization: `Bearer ${key}`, "User-Agent": "Headroom" };
  let page = null,
    month = 0,
    today = 0;
  for (let i = 0; i < 5; i++) {
    const q = new URLSearchParams({ start_time: String(start), bucket_width: "1d", limit: "31" });
    if (page) q.set("page", page);
    const j = await getJson(`${OPENAI}/v1/organization/costs?${q}`, headers, fetchImpl);
    for (const b of j.data || []) {
      const dollars = (b.results || []).reduce((s, r) => s + (Number(r.amount?.value) || 0), 0);
      month += dollars;
      if (b.start_time * 1000 >= todayStart(now)) today += dollars;
    }
    if (!j.has_more || !j.next_page) break;
    page = j.next_page;
  }
  return { month, today };
}

async function fetchSpend(keys, opts) {
  const out = {};
  for (const [id, fn, key] of [
    ["anthropic", anthropicSpend, keys.anthropic],
    ["openai", openaiSpend, keys.openai],
  ]) {
    if (!key) {
      out[id] = { state: "absent" };
      continue;
    }
    try {
      out[id] = { state: "ok", ...(await fn(key, opts)) };
    } catch (e) {
      out[id] = { state: e.auth ? "expired" : "error", message: e.message };
    }
  }
  return out;
}

module.exports = { fetchSpend, anthropicSpend, openaiSpend };
