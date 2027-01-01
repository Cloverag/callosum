import { useCallback, useEffect, useState } from "react";

const SAVED = "meridian:saved";

/** The assistant panel saved something, so the page beside it may be out of date. */
export const announceSaved = () => window.dispatchEvent(new Event(SAVED));

/** Calls back after every such save. What it returns stops that. */
export function onSaved(reload: () => unknown) {
  const again = () => void reload();
  window.addEventListener(SAVED, again);
  return () => window.removeEventListener(SAVED, again);
}

/** `reload` must be stable. */
export function useSaved(reload: () => unknown) {
  useEffect(() => onSaved(reload), [reload]);
}

/** How many such saves there were, for a page whose effect reads everything: as a dependency it reads again. */
export function useSaves(): number {
  const [saves, setSaves] = useState(0);
  useSaved(useCallback(() => setSaves((n) => n + 1), []));
  return saves;
}
