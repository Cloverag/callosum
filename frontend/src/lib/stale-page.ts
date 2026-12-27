/** A page opened before a release asks for files that the release replaced. */
export const isStale = (error: Error) => error.name === "ChunkLoadError" || /load(?:ing)? chunk|dynamically imported module/i.test(String(error));

const KEY = "meridian:reloaded-at";

/** Loads the new version by itself. Once a minute at most, or a release that is itself broken would reload for ever. */
export function reloadIfStale(error: Error, reload = () => window.location.reload()) {
  // Offline, the file is missing for another reason, and a reload would lose the page as well.
  if (!navigator.onLine || !isStale(error)) return;
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY)) < 60_000) return;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return; // Storage is blocked, so nobody could tell a second reload from a hundredth. The page has a button.
  }
  reload();
}
