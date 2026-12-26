"use client";

import { useState } from "react";
import { Menu, PanelRightOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { MeridianMark } from "./meridian-mark";
import { Button } from "./ui/button";
import { Monogram } from "./ui/monogram";
import { useSession } from "./session-gate";
import { ThemeToggle } from "./theme";

/**
 * Who is signed in, the way to ask, and the way out. Everything here comes from the session.
 *
 * Clearance is shown because it decides what every page below returns. There is no search box and
 * no bell: neither exists yet, and a control for a missing feature is a promise.
 */
export default function Header({ onMenuClick, onAskClick, askOpen = false }: {
  onMenuClick?: () => void;
  onAskClick?: () => void;
  askOpen?: boolean;
}) {
  const session = useSession();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    if (!session) return;
    setSigningOut(true);
    try {
      await session.signOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <header className="flex h-16 shrink-0 items-center gap-2 px-4 sm:px-8 lg:gap-3">
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open navigation"
        className="-ml-2 grid size-10 shrink-0 place-items-center rounded-(--radius-control) text-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus lg:hidden"
      >
        <Menu className="size-5" aria-hidden />
      </button>

      {session && (
        <>
          {/* Folds away on a phone. Settings shows all three in full. */}
          <Monogram name={session.context.name} className="max-sm:hidden" />
          <p className="hidden min-w-0 truncate text-sm text-muted-foreground sm:block">
            <span className="font-medium text-foreground">{session.context.name}</span>
            {", "}
            <span className="capitalize">{session.context.role}</span>
            {", "}
            <span>Clearance {session.context.clearance}</span>
          </p>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {/* On a phone the theme is chosen in Settings. */}
            <ThemeToggle className="max-sm:hidden" />
            <Button variant="ghost" size="sm" onClick={signOut} loading={signingOut}>
              Sign out
            </Button>
            {/* Gone while the panel stands beside the page: the panel has its own way to close. */}
            <Button onClick={onAskClick} aria-expanded={askOpen} title="Ask Meridian (Ctrl+J)" className={cn(askOpen && "xl:hidden")}>
              <MeridianMark className="size-4" />
              Ask Meridian
              <PanelRightOpen className="max-sm:hidden" aria-hidden />
            </Button>
          </div>
        </>
      )}
    </header>
  );
}
