import { useEffect, useState } from "react";

/** Which statuses a list is narrowed to, kept in the address so Back and a copied link both bring it back. */
export function useFilter<S extends string>(known: readonly S[]): [Set<S>, (next: Set<S>) => void] {
  const [active, setActive] = useState<Set<S>>(new Set());
  useEffect(() => {
    // Read once the page is in place: until then the address is still that of the page before it.
    const asked = new URLSearchParams(window.location.search).get("status")?.split(",") ?? [];
    const found = known.filter((s) => asked.includes(s));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the address lives outside React.
    if (found.length > 0) setActive(new Set(found));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- read once; `known` is a constant.
  }, []);
  return [active, (next) => {
    setActive(next);
    window.history.replaceState(null, "", window.location.pathname + (next.size > 0 ? `?status=${[...next].join(",")}` : ""));
  }];
}
