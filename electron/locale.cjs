// Read-only OS language preference, safe to expose as data over the desktop IPC.
// The Electron API is available before createWindow in normal startup; a null
// shape is also accepted so this fallback is testable without launching Electron.
function preferredSystemLanguages(app) {
  const api = app ?? {};
  let values = [];
  try {
    values = typeof api.getPreferredSystemLanguages === "function"
      ? api.getPreferredSystemLanguages()
      : [];
  } catch {
    values = [];
  }
  if ((!Array.isArray(values) || values.length === 0) && typeof api.getLocale === "function") {
    try { values = [api.getLocale()]; } catch { values = []; }
  }
  return (Array.isArray(values) ? values : [])
    .filter((value) => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim().slice(0, 40))
    .slice(0, 8);
}

module.exports = { preferredSystemLanguages };
