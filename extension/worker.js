chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type !== "sync" || !/^https:\/\/(chatgpt\.com\/|claude\.ai\/)/.test(sender.url || ""))
    return;
  (async () => {
    try {
      const { token } = await chrome.storage.local.get("token");
      if (!token) return;
      const r = await fetch("http://127.0.0.1:17642/sync", {
        method: "POST",
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: JSON.stringify(msg.payload),
      });
      await chrome.storage.local.set({
        status: r.ok
          ? "Last sync: " + new Date().toLocaleTimeString()
          : "Pairing rejected; check desktop key",
      });
    } catch {
      await chrome.storage.local.set({ status: "Desktop unavailable" });
    } finally {
      reply({});
    }
  })();
  return true;
});
