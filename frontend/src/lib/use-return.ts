import { useEffect } from "react";
import { usePathname } from "next/navigation";

type Entry = { key: string; url?: string };
type Navigates = Event & { navigationType?: string; destination?: Entry };
type Visits = EventTarget & { currentEntry: Entry | null };
/** Where a reader was: how far down, and which link of the page they were on. */
type Spot = { top: number; link: number; href: string | null };

const spots = new Map<string, Spot>();
let wanted: Spot | null = null;

const links = () => [...document.querySelectorAll<HTMLAnchorElement>("#main a[href]")];

/** To a place, once the page is as long as it was. */
function takeUp(spot: Spot) {
  const main = document.getElementById("main");
  if (!main) return;
  let tries = 0;
  let calm = 0;
  const stop = () => {
    clearInterval(timer);
    for (const moved of ["wheel", "touchstart", "keydown", "pointerdown"]) window.removeEventListener(moved, stop);
  };
  const timer = setInterval(() => {
    // Long enough again, or as long as it will get.
    if (main.scrollHeight - main.clientHeight < spot.top && ++tries < 200) return;
    const all = links();
    const link = all[spot.link]?.getAttribute("href") === spot.href ? all[spot.link] : all.find((a) => a.getAttribute("href") === spot.href);
    if (spot.href && !link && ++tries < 200) return;
    if (calm === 0) link?.focus({ preventScroll: true });
    // Other parts of the page may still load above it and push it away, so it is held there for half a second.
    calm = main.scrollTop === spot.top ? calm + 1 : 1;
    main.scrollTop = spot.top;
    if (calm > 10 || ++tries >= 240) stop();
  }, 50);
  // The reader has moved on by themselves.
  for (const moved of ["wheel", "touchstart", "keydown", "pointerdown"]) window.addEventListener(moved, stop, { passive: true });
  return stop;
}

/**
 * Back returns the reader to the line they left. The page scrolls inside `#main`, which the browser does not
 * remember, and its lists load after it is drawn, so the place is kept here and taken up once it exists again.
 * A browser without the Navigation API starts at the top, as it always did.
 */
export function useReturn() {
  const pathname = usePathname();

  useEffect(() => {
    const visits = (window as { navigation?: Visits }).navigation;
    if (!visits) return;
    const keep = (at: Element | null) => {
      const main = document.getElementById("main");
      const link = at?.closest<HTMLAnchorElement>("a[href]") ?? null;
      if (main && visits.currentEntry) spots.set(visits.currentEntry.key, { top: main.scrollTop, link: link ? links().indexOf(link) : -1, href: link?.getAttribute("href") ?? null });
    };
    const onClick = (e: MouseEvent) => {
      wanted = null;
      if (e.target instanceof Element && e.target.closest("a[href]")) keep(e.target);
    };
    const onLeave = (e: Navigates) => {
      if (e.navigationType !== "traverse") return;
      keep(document.activeElement);
      wanted = (e.destination && spots.get(e.destination.key)) ?? null;
      // Back to another place on the same page, which is not drawn again.
      if (wanted && e.destination?.url && new URL(e.destination.url).pathname === window.location.pathname) {
        const spot = wanted;
        wanted = null;
        setTimeout(() => takeUp(spot), 60);
      }
    };
    window.addEventListener("click", onClick, true);
    visits.addEventListener("navigate", onLeave);
    return () => {
      window.removeEventListener("click", onClick, true);
      visits.removeEventListener("navigate", onLeave);
    };
  }, []);

  useEffect(() => {
    const spot = wanted;
    wanted = null;
    return spot ? takeUp(spot) : undefined;
  }, [pathname]);
}
