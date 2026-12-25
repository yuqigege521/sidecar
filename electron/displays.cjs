// Strictly local helpers for choosing a display and mapping a normalized focus
// rectangle to that exact monitor. No coordinates from another display leak in.
function availableDisplays(displays, selectedId, primaryId) {
  const primary = displays.find((d) => String(d.id) === String(primaryId)) ?? displays[0];
  const selected = displays.find((d) => String(d.id) === String(selectedId));
  return selected ?? primary ?? null;
}

function displayInfo(display, primaryId) {
  return {
    id: String(display.id),
    label: display.label || `Display ${display.id}`,
    bounds: display.bounds,
    primary: String(display.id) === String(primaryId),
  };
}

function focusPixels(focus, bounds) {
  return {
    x: Math.max(0, Math.min(0.98, focus.x)) * bounds.width,
    y: Math.max(0, Math.min(0.98, focus.y)) * bounds.height,
    w: Math.min(1, Math.max(0.02, focus.w)) * bounds.width,
    h: Math.min(1, Math.max(0.02, focus.h)) * bounds.height,
  };
}

module.exports = { availableDisplays, displayInfo, focusPixels };
