// Small display helpers shared by the widget and settings pages.
const fmt = {
  pct: (v) => `${Math.round(v)}%`,
  money: (v) => (v >= 100 ? `$${Math.round(v).toLocaleString()}` : `$${(v || 0).toFixed(2)}`),
  tokens(n) {
    if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
    if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
    if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
    return String(n || 0);
  },
  // "2h 14m", "3d 4h", "now"
  until(iso, now = Date.now()) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return null;
    let m = Math.round((t - now) / 60000);
    if (m <= 0) return "now";
    const d = Math.floor(m / 1440);
    m -= d * 1440;
    const h = Math.floor(m / 60);
    m -= h * 60;
    if (d) return `${d}d ${h}h`;
    if (h) return `${h}h ${m}m`;
    return `${m}m`;
  },
  // "Thu 9:00 AM" for resets more than a day away
  when(iso) {
    const t = new Date(iso);
    return t.toLocaleString(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });
  },
  level: (used) => (used >= 90 ? "high" : used >= 75 ? "warn" : "ok"),
  plan: (p) => (p ? String(p).replace(/^\w/, (c) => c.toUpperCase()).replace(/_/g, " ") : ""),
  time: (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }),
};
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
