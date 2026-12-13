// Window placement maths. All values are device-independent pixels.

// Where the taskbar is on a display: the strip of `bounds` that `workArea` leaves out.
function taskbarRect(bounds, workArea) {
  const bottom = bounds.y + bounds.height - (workArea.y + workArea.height);
  const top = workArea.y - bounds.y;
  if (bottom >= 24) return { edge: "bottom", y: workArea.y + workArea.height, height: bottom };
  if (top >= 24) return { edge: "top", y: bounds.y, height: top };
  return null; // auto-hide or side taskbar
}

// The strip that sits in the taskbar's empty space, `offset` px from the left edge of the display.
function stripBounds(bounds, workArea, offset, width) {
  const bar = taskbarRect(bounds, workArea);
  const w = Math.min(width, bounds.width - 8);
  const x = bounds.x + Math.max(4, Math.min(bounds.width - w - 4, Math.round(offset)));
  if (!bar) return { x, y: workArea.y + workArea.height - 44, width: w, height: 40, floating: true };
  return { x, y: bar.y, width: w, height: bar.height, floating: false };
}

// The card in a screen corner, kept inside the work area.
function cornerBounds(workArea, corner, size, margin = 12) {
  const right = corner.endsWith("right"),
    bottom = corner.startsWith("bottom");
  return {
    x: right ? workArea.x + workArea.width - size.width - margin : workArea.x + margin,
    y: bottom ? workArea.y + workArea.height - size.height - margin : workArea.y + margin,
    width: size.width,
    height: size.height,
  };
}

// The card popping up from the taskbar strip.
function popupBounds(strip, workArea, size, edge = "bottom") {
  const x = Math.max(workArea.x + 8, Math.min(workArea.x + workArea.width - size.width - 8, strip.x));
  const y = edge === "top" ? workArea.y + 8 : workArea.y + workArea.height - size.height - 8;
  return { x, y, width: size.width, height: size.height };
}

// Keep a dragged card fully on screen.
function clampInto(rect, workArea) {
  return {
    ...rect,
    x: Math.max(workArea.x, Math.min(workArea.x + workArea.width - rect.width, rect.x)),
    y: Math.max(workArea.y, Math.min(workArea.y + workArea.height - rect.height, rect.y)),
  };
}

module.exports = { taskbarRect, stripBounds, cornerBounds, popupBounds, clampInto };
