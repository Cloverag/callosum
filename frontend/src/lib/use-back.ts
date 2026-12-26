import { useEffect, useRef } from "react";

type Leaving = Event & { navigationType?: string };

type Visits = EventTarget & { currentEntry: { index: number } | null; entries(): { sameDocument: boolean }[] };

/** What is open, the newest last. Only that one answers. */
const layers: object[] = [];

/**
 * Back closes what is open over the page before it leaves the page, as every phone app does.
 * A browser without the Navigation API goes back as it always did, and typed text is kept either way.
 */
export function useBack(open: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    const history = (window as { navigation?: Visits }).navigation;
    if (!open || !history) return;
    // On the first page of a visit Back belongs to another site, and no page may refuse that. One step more on this page makes it ours.
    const at = history.currentEntry?.index ?? 0;
    if (!history.entries()[at - 1]?.sameDocument) window.history.pushState(null, "");
    const layer = {};
    layers.push(layer);
    const onLeave = (e: Leaving) => {
      // The browser lets a page refuse only once per click or key, so nobody can be locked in.
      if (e.navigationType !== "traverse" || !e.cancelable || e.defaultPrevented || layers.at(-1) !== layer) return;
      e.preventDefault();
      latest.current();
    };
    history.addEventListener("navigate", onLeave);
    return () => {
      history.removeEventListener("navigate", onLeave);
      layers.splice(layers.indexOf(layer), 1);
    };
  }, [open]);
}
