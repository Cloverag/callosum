import { useEffect } from "react";

/**
 * Takes the reader to the record named after the `#` once the list that holds it is on the page, and
 * rests focus there, so the ribbon marks which one was meant. The browser looks before the list has loaded.
 */
export function usePlace(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    let shown = "";
    const go = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (id === shown) return;
      shown = id;
      const found = id ? document.getElementById(id) : null;
      const record = found?.closest<HTMLElement>("mark") ?? found; // two quotes that overlap share one mark
      if (!record) return;
      record.tabIndex = -1;
      // In the middle, or the edge of the page cuts what stands above it in half. A long one from its first line.
      record.scrollIntoView?.({ block: record.offsetHeight > window.innerHeight * 0.6 ? "start" : "center" });
      record.focus({ preventScroll: true });
    };
    go();
    // A link to another record on this same page changes only the `#`, and Next does not say so.
    const later = () => setTimeout(go, 80);
    window.addEventListener("click", later);
    window.addEventListener("hashchange", go);
    return () => {
      window.removeEventListener("click", later);
      window.removeEventListener("hashchange", go);
    };
  }, [ready]);
}

/** For the record itself. */
export const placed = "scroll-mt-8 outline-none focus:shadow-[inset_4px_0_0_var(--ribbon)]";
