// Coordinates are device-independent pixels.
function placement(b, a, offset = 150, vertical = 0, requestedWidth = 380) {
  const bottom = b.y + b.height - a.y - a.height,
    top = a.y - b.y;
  const h = bottom > 0 ? bottom : top;
  if (h < 24) return null;
  const clamp = (n, l, u) => Math.max(l, Math.min(u, n));
  const width = Math.min(clamp(Number(requestedWidth) || 380, 220, 520), b.width - 8);
  return {
    x: b.x + clamp(Number(offset) || 0, 4, b.width - width - 4),
    y: clamp(
      (bottom > 0 ? a.y + a.height : b.y) + (Number(vertical) || 0),
      b.y,
      b.y + b.height - h,
    ),
    width,
    height: h,
  };
}
module.exports = { placement };
