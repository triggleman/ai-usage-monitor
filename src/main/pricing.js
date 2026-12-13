// Claude API list prices in USD per million tokens, used to estimate what Claude Code usage would
// cost at API rates. Source: platform.claude.com/docs/en/about-claude/pricing (December 2026).
// [pattern, input, 5m cache write, 1h cache write, cache read, output]
const TABLE = [
  [/(fable|mythos)-5-2/, 8, 10, 16, 0.2, 40],
  [/(fable|mythos)-5-1/, 10, 12.5, 20, 0.25, 50],
  [/(fable|mythos)-5/, 10, 12.5, 20, 1, 50],
  [/opus-5-5/, 4, 5, 8, 0.2, 20],
  [/opus-5/, 5, 6.25, 10, 0.5, 25],
  [/opus-4-[5-9]/, 5, 6.25, 10, 0.5, 25],
  [/opus-4|opus-3/, 15, 18.75, 30, 1.5, 75],
  [/sonnet-5-5/, 2, 2.5, 4, 0.1, 10],
  [/sonnet-5/, 2, 2.5, 4, 0.2, 10],
  [/sonnet-4|sonnet-3/, 3, 3.75, 6, 0.3, 15],
  [/haiku-4-5/, 1, 1.25, 2, 0.1, 5],
  [/haiku-3-5/, 0.8, 1, 1.6, 0.08, 4],
];
// Haiku 5.5 is priced by prompt length (over 100k prompt tokens costs more).
const HAIKU_55 = [
  [0.1, 0.125, 0.2, 0.01, 0.5],
  [0.5, 0.625, 1, 0.05, 2.5],
];

function rates(model, promptTokens) {
  const id = String(model || "").toLowerCase();
  if (/haiku-5-5/.test(id)) return HAIKU_55[promptTokens > 100000 ? 1 : 0];
  const row = TABLE.find(([re]) => re.test(id));
  return row ? row.slice(1) : null;
}

// usage: an Anthropic `usage` object from a Claude Code log line. Returns USD or null if unknown model.
function costOf(model, u) {
  const write1h = u.cache_creation?.ephemeral_1h_input_tokens || 0;
  const writeAll = u.cache_creation_input_tokens || 0;
  const write5m = Math.max(0, writeAll - write1h);
  const input = u.input_tokens || 0,
    read = u.cache_read_input_tokens || 0,
    output = u.output_tokens || 0;
  const r = rates(model, input + writeAll + read);
  if (!r) return null;
  const [pi, pw5, pw1h, pr, po] = r;
  return (input * pi + write5m * pw5 + write1h * pw1h + read * pr + output * po) / 1e6;
}

module.exports = { costOf, rates };
