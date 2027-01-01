/** Lists that arrive in pages: what is loaded, the way to more, and a record linked to from further down. */
import { useCallback, useEffect, useRef, useState } from "react";
import { asApiError } from "@/components/ui/load-failed";
import type { ApiError } from "@/lib/http";

/** What one page holds: about what a few screens show. */
export const PAGE = 50;
/** The most the server gives in one answer. */
const MOST = 500;

type Page<T> = { items: T[]; total: number; next: string | null };

/** One that moved down the order between two answers comes twice, and is shown once. */
const join = <T extends { id: string }>(have: T[], more: T[]) => {
  const seen = new Set(have.map((r) => r.id));
  return [...have, ...more.filter((r) => !seen.has(r.id))];
};

/** Pages one after another, until `wanted` records are there or there are no more. */
export async function readPages<T extends { id: string }, P extends Page<T>>(read: (limit: number, after?: string) => Promise<P>, wanted: number): Promise<P> {
  let page = await read(Math.min(wanted, MOST));
  let items = page.items;
  while (page.next && items.length < wanted) {
    page = await read(Math.min(wanted - items.length, MOST), page.next);
    items = join(items, page.items);
  }
  return { ...page, items };
}

/**
 * How much was loaded at each place in the history, so that Back finds the page as long as it was (`use-return.ts`).
 * A browser without the Navigation API cannot tell its places apart, and remembers none.
 */
const reached = new WeakMap<object, Map<string, number>>();
const placesOf = (list: object) => reached.get(list) ?? reached.set(list, new Map()).get(list)!;
const place = (of: string) => {
  const key = (window as { navigation?: { currentEntry?: { key: string } | null } }).navigation?.currentEntry?.key;
  return key ? `${key}|${of}` : null;
};

/**
 * The first page of a list, and more on request. While the whole list fits in what is loaded, the page
 * filters it itself and `filter` is not sent: nothing is asked for again. Once it does not fit, the
 * server filters, or records further down would silently be missing. `always` is for what only the server can
 * filter, such as words to search for. `read` must not change between renders.
 */
export function usePaged<T extends { id: string }, P extends Page<T>>(read: (filter: string, limit: number, after?: string) => Promise<P>, filter = "", always = false) {
  const [got, setGot] = useState<(P & { of: string }) | null>(null);
  const [partial, setPartial] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const [moreError, setMoreError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const of = partial || always ? filter : "";
  /** How far the reader has gone, so a reload after a save does not take records away. */
  const wanted = useRef<{ of: string | null; n: number }>({ of: null, n: PAGE });
  /** Only the newest request may change what is shown. */
  const turn = useRef(0);
  const landed = useRef(0);
  const now = useRef<{ of: string; run: (further: number) => Promise<T[] | void> } | null>(null);

  // "Show more" reads what is shown again with it: joined to an older answer, it would bring back what a save just changed.
  const fetchUpTo = useCallback((further: number): Promise<T[] | void> => {
    // A save or a timer may still hold the reader of a filter that was left meanwhile. What is on screen is read again.
    if (now.current && now.current.of !== of) return now.current.run(further);
    if (wanted.current.of !== of) wanted.current = { of, n: placesOf(read).get(place(of) ?? "") ?? PAGE };
    const n = (wanted.current.n += further);
    const mine = ++turn.current;
    return readPages((limit, after) => read(of, limit, after), n).then(
      (page) => {
        if (mine !== turn.current) return;
        landed.current = mine;
        const here = place(of);
        if (here && n > PAGE) placesOf(read).set(here, n);
        setGot({ ...page, of });
        if (!of) setPartial(page.next !== null);
        setBusy(false);
        setError(null);
        setMoreError(null);
        return page.items;
      },
      (e) => {
        if (mine !== turn.current) return;
        landed.current = mine;
        setBusy(false);
        if (further) {
          wanted.current.n -= further;
          setMoreError(asApiError(e));
        } else setError(asApiError(e));
      },
    );
  }, [read, of]);
  useEffect(() => {
    now.current = { of, run: fetchUpTo };
  }, [of, fetchUpTo]);
  const load = useCallback(() => fetchUpTo(0), [fetchUpTo]);

  const page = got?.of === of ? got : null;

  function more() {
    setBusy(true);
    setMoreError(null);
    return fetchUpTo(PAGE);
  }

  /** For what the page already knows the server did. An answer on its way may not know it yet, so it is asked for again. */
  const change = useCallback((edit: (page: P) => P) => {
    setGot((was) => was && { ...edit(was), of: was.of });
    if (landed.current !== turn.current) void load();
  }, [load]);

  /** `last` may be the answer to an earlier filter: its counts still hold while the next one loads. */
  return { page, last: got, partial, error, load, more, busy, moreError, change };
}

/**
 * The record named after the `#`, when it is further down than what is loaded: read on its own, so a
 * link to it still lands. `waiting` until it has arrived or turned out not to exist.
 */
export function useLinked<T extends { id: string }>(items: T[] | null, partial: boolean, get: (id: string) => Promise<T>): { record?: T; waiting: boolean } {
  const [hash, setHash] = useState("");
  const [got, setGot] = useState<{ id: string; record?: T } | null>(null);
  useEffect(() => {
    const read = () => setHash(decodeURIComponent(window.location.hash.slice(1)));
    // Next changes the `#` without saying so, as in `usePlace`.
    const later = () => setTimeout(read, 60);
    read();
    window.addEventListener("hashchange", read);
    window.addEventListener("click", later);
    return () => {
      window.removeEventListener("hashchange", read);
      window.removeEventListener("click", later);
    };
  }, []);
  const missing = partial && !!items && /^[0-9a-f-]{36}$/i.test(hash) && !items.some((r) => r.id === hash);
  // `items` too: after a save the linked record is as stale as the list.
  useEffect(() => {
    if (!missing) return;
    let live = true;
    get(hash).then((record) => live && setGot({ id: hash, record }), () => live && setGot({ id: hash }));
    return () => {
      live = false;
    };
  }, [missing, hash, get, items]);
  const answer = missing && got?.id === hash ? got : null;
  return { record: answer?.record, waiting: missing && !answer };
}
