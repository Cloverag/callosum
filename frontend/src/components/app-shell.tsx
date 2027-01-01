"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import Sidebar, { MobileNav } from "@/components/Sidebar";
import Header from "@/components/Header";
import { AssistantRail } from "@/components/AssistantRail";
import { RETRIED } from "@/components/ui/load-failed";
import { useReturn } from "@/lib/use-return";
import { AskContext } from "@/components/assistant/ask-context";

/**
 * The cover (sidebar), the desk (header and page), and the assistant beside them. `children` arrives already
 * rendered and passes straight through, so the page stays a Server Component.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const [navOpen, setNavOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const sayRef = useRef<((text: string) => void) | null>(null);
  const ask = useCallback((text: string) => {
    setAskOpen(true);
    sayRef.current?.(text);
  }, []);
  const pathname = usePathname();
  useReturn();

  useEffect(() => {
    try {
      if (!sessionStorage.getItem(RETRIED)) return;
      sessionStorage.removeItem(RETRIED);
      document.getElementById("main")?.focus();
    } catch { /* no storage, nothing kept */ }
  }, []);

  // The link that was followed has gone with its page, and the keyboard would start again at the very top.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) return void (first.current = false);
    let tries = 0;
    // A page that is still loading has no title yet.
    const t = setInterval(() => {
      const title = document.querySelector<HTMLElement>("#main h1");
      if (!title && ++tries < 100) return;
      clearInterval(t);
      if (!title || document.activeElement !== document.body) return;
      title.tabIndex = -1;
      title.focus({ preventScroll: true });
    }, 100);
    return () => clearInterval(t);
  }, [pathname]);

  // Close the drawer when the route changes. Tapping a link inside it should not
  // leave it hanging open over the page it navigated to.
  // A block pair, not a line comment, because __tests__/mobile-shell.test.ts matches this effect's source.
  /* eslint-disable react-hooks/set-state-in-effect -- pre-existing, left as-is: closes the drawer when the route changes. */
  useEffect(() => {
    setNavOpen(false);
  }, [pathname]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // Close the drawer if the viewport grows past the static-sidebar breakpoint.
  // 1024px is Tailwind's `lg`, the same breakpoint the sidebar's `lg:flex` and
  // the drawer's `lg:hidden` use — kept in sync by hand because Tailwind v4 has
  // no JS-readable config here. Without this, a resize while the drawer is open
  // leaves Base UI's focus trap active on a `display:none` element.
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 1024px)");
    const onChange = () => {
      if (mq.matches) setNavOpen(false);
    };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  // Whoever opens an invitation is not in any company yet: there is nothing to navigate or ask.
  if (pathname === "/join") return children;

  return (
    <div data-ask={askOpen || undefined} className="flex h-dvh overflow-hidden bg-surface text-foreground lg:bg-cover">
      <a
        href="#main"
        className="sr-only z-50 rounded-(--radius-control) bg-accent text-sm font-medium text-accent-foreground focus-visible:not-sr-only focus-visible:absolute focus-visible:px-4 focus-visible:py-2.5 focus-visible:top-3 focus-visible:left-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
      >
        Skip to the page
      </a>
      <Sidebar />
      <MobileNav open={navOpen} onOpenChange={setNavOpen} />
      {/* The desk, set into the cover. On a small screen the desk is all there is room for. */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-surface lg:my-2 lg:mr-2 lg:rounded-(--radius-modal)">
        <Header onMenuClick={() => setNavOpen(true)} onAskClick={() => setAskOpen((was) => !was)} askOpen={askOpen} />
        <main id="main" tabIndex={-1} className="relative flex-1 overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus"><AskContext value={ask}>{children}</AskContext></main>
      </div>
      <AssistantRail open={askOpen} onOpenChange={setAskOpen} sayRef={sayRef} />
    </div>
  );
}
