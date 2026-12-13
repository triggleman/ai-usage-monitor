const assert = require("assert/strict"),
  parse = require("./extension/parser");
const now = new Date(2026, 11, 12, 14, 30).getTime();
let c = parse(
  "Plan usage limits Pro Current session Resets at 5:40 PM 24% used Weekly limits Learn more All models Resets Tue 11:00 PM 41% used Limit resets",
  "claude",
  now,
);
assert.equal(c.claude.percent, 24);
assert.equal(c.weekly.percent, 41);
assert.equal(new Date(c.claude.reset).getHours(), 17);
assert.equal(new Date(c.weekly.reset).getDay(), 2);
let g = parse(
  "Plan limits 5-hour limit Resets in 5h 0m 100% left Weekly limit Resets in 6d 18h 99% left Usage limit resets",
  "gpt",
  now,
);
assert.equal(g.gpt.percent, 0);
assert.equal(g.gptWeekly.percent, 1);
assert.equal(Date.parse(g.gpt.reset) - now, 18000000);
assert.deepEqual(parse("Current session 105% used", "claude"), {});
console.log("Parser tests passed");
// V1.5.3: spelled-out units ("2 hr 39 min") must count minutes too.
const later = parse("Plan usage limits Current session Resets in 2 hr 39 min 24% used", "claude", now);
assert.equal(Date.parse(later.claude.reset) - now, (2 * 60 + 39) * 60000);
const longer = parse("Current session Resets in 1 day, 3 hours 10% used", "claude", now);
assert.equal(Date.parse(longer.claude.reset) - now, 27 * 3600000);
console.log("Reset unit tests passed");
