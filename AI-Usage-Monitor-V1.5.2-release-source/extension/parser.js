function parseUsage(text, provider, now = Date.now()) {
  const out = {},
    flat = text.replace(/\s+/g, " "),
    labels =
      provider === "gpt"
        ? [
            ["gpt", "5-hour limit"],
            ["gptWeekly", "Weekly limit"],
          ]
        : [
            ["claude", "Current session"],
            ["weekly", "All models"],
          ];
  for (const [key, label] of labels) {
    const re = new RegExp("\\b" + label + "\\b", "ig");
    for (const match of flat.matchAll(re)) {
      const part = flat
        .slice(match.index + match[0].length, match.index + match[0].length + 240)
        .split(
          /Weekly limits?\b|All models\b|Current session\b|5-hour limit\b|Limit resets\b|Usage limit resets\b|Sonnet only\b|Opus only\b/i,
        )[0];
      const m = part.match(/\b(\d{1,3}(?:\.\d+)?)\s*%\s*(used|consumed|left|remaining)\b/i);
      if (!m || +m[1] > 100) continue;
      const v = { percent: /left|remaining/i.test(m[2]) ? 100 - Number(m[1]) : Number(m[1]) };
      const reset = part.match(
        /Resets\s+(in\s+(?:\d+\s*(?:days?|d|hours?|hrs?|h|minutes?|mins?|m)\b\s*(?:and\s+|,\s*)?)+|(?:at\s+)?(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)(?:day)?\s+)?\d{1,2}:\d{2}\s*(?:AM|PM))/i,
      );
      if (reset) {
        const raw = reset[1].trim();
        let d = new Date(now);
        if (/^in/i.test(raw)) {
          let ms = 0;
          for (const a of raw.matchAll(/(\d+)\s*([dhm])[a-z]*/gi))
            ms += +a[1] * { d: 86400000, h: 3600000, m: 60000 }[a[2].toLowerCase()];
          v.reset = new Date(now + ms).toISOString();
        } else {
          const a = raw.match(
            /(?:(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\w*\s+)?(\d{1,2}):(\d{2})\s*(AM|PM)/i,
          );
          if (a) {
            d.setHours((+a[2] % 12) + (/pm/i.test(a[4]) ? 12 : 0), +a[3], 0, 0);
            if (a[1]) {
              const day = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"].indexOf(
                a[1].toLowerCase(),
              );
              d.setDate(d.getDate() + ((day - d.getDay() + 7) % 7));
              if (+d < now) d.setDate(d.getDate() + 7);
            } else if (+d < now) d.setDate(d.getDate() + 1);
            v.reset = d.toISOString();
          }
        }
      }
      out[key] = v;
      break;
    }
  }
  return out;
}
if (typeof module !== "undefined") module.exports = parseUsage;
