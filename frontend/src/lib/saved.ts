import { useEffect } from "react";

const SAVED = "meridian:saved";

/** The assistant panel saved something, so the page beside it may be out of date. */
export const announceSaved = () => window.dispatchEvent(new Event(SAVED));

/** `reload` must be stable. */
export function useSaved(reload: () => unknown) {
  useEffect(() => {
    const again = () => void reload();
    window.addEventListener(SAVED, again);
    return () => window.removeEventListener(SAVED, again);
  }, [reload]);
}
