"use client";

import { usePathname } from "next/navigation";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { useState } from "react";
import { Gavel, ListTodo, LogOut, Presentation, Settings, Sun, Users, Waypoints, type LucideIcon } from "lucide-react";
import { LAST_PLACES, PLACES, placeOf, type Place } from "@/lib/pages";
import { useBack } from "@/lib/use-back";
import { cn } from "@/lib/utils";
import { MeridianMark } from "./meridian-mark";
import { useSession } from "./session-gate";
import { Monogram } from "./ui/monogram";
import { NavItem } from "./ui/nav-item";

const ICONS: Record<string, LucideIcon> = {
  Today: Sun, Meetings: Presentation, Decisions: Gavel, Commitments: ListTodo, Memory: Waypoints, People: Users, Settings,
};

/** By clearance, lowest first. It decides what every page returns, so it is said, in words. */
const SEES = ["sees public records", "sees investor records", "sees internal records", "sees confidential records", "sees everything"];

/** Who is signed in, and the way out. */
function Account() {
  const session = useSession();
  const [signingOut, setSigningOut] = useState(false);
  if (!session) return null;
  const { name, role, clearance } = session.context;

  async function signOut() {
    setSigningOut(true);
    try {
      await session!.signOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="flex items-center gap-3 border-t border-cover-raised px-5 py-4">
      <Monogram name={name} />
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-medium text-cover-foreground">{name}</p>
        <p className="mt-0.5 text-xs text-cover-muted"><span className="capitalize">{role}</span>, {SEES[clearance] ?? "sees what your role allows"}</p>
      </div>
      <button
        type="button"
        onClick={signOut}
        disabled={signingOut}
        aria-label="Sign out"
        title="Sign out"
        className="-mr-2 grid size-9 shrink-0 place-items-center rounded-(--radius-control) text-cover-muted transition-colors duration-(--duration-hover) hover:bg-cover-raised hover:text-cover-foreground disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ribbon"
      >
        <LogOut className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/**
 * The logo lockup and the nav list — the whole content of the rail, minus the
 * `<aside>` frame. Shared verbatim between the static desktop rail and the
 * mobile drawer so the two cannot drift.
 *
 * `onNavigate` fires on any click inside the list (a `<Link>` activation, by
 * mouse or keyboard, bubbles a click). The drawer passes it to close itself —
 * the route-change effect in `app-shell.tsx` covers navigation to a NEW route,
 * but tapping the link for the route you are already on changes nothing and
 * would otherwise leave the drawer sitting open over the page.
 */
function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const here = placeOf(pathname)?.label;
  const company = useSession()?.context.company?.name;
  const line = ({ label, pages }: Place) => <NavItem key={label} href={pages[0].href} label={label} icon={ICONS[label]} active={label !== here ? undefined : pathname === pages[0].href ? "page" : "true"} />;
  return (
    <>
      <div className="flex h-20 shrink-0 items-center gap-3 px-6">
        <MeridianMark className="size-6 shrink-0 text-ribbon" />
        <span className="min-w-0">
          <span className="block text-xl leading-tight font-bold tracking-[-0.02em] text-cover-foreground">Meridian</span>
          {/* Somebody on two boards has to see whose this is. */}
          <span className="block truncate text-xs text-cover-muted" title={company}>{company ?? "Your board’s memory"}</span>
        </span>
      </div>

      <nav aria-label="Workspace" className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-3" onClick={onNavigate}>
        {PLACES.map(line)}
        <div className="mt-auto flex flex-col gap-1 pt-6">{LAST_PLACES.map(line)}</div>
      </nav>

      <Account />
    </>
  );
}

/** The sidebar, from `lg` up. Below it `MobileNav` shows the same list in a drawer. */
export default function Sidebar() {
  return (
    <aside aria-label="Sidebar" className="hidden h-full w-[216px] shrink-0 flex-col lg:flex">
      <SidebarNav />
    </aside>
  );
}

/**
 * The same rail as an off-canvas drawer, below `lg` only. Built on Base UI's
 * Dialog — the primitive traps focus, sets `role="dialog"` + `aria-modal`,
 * closes on Escape and on a backdrop click, makes the rest of the page inert,
 * and restores focus to the trigger (the header hamburger) on close. The only
 * thing added here is the left-edge slide, via `data-starting-style` /
 * `data-ending-style` and the motion tokens — same idiom as
 * `components/ui/dialog.tsx`.
 */
export function MobileNav({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  useBack(open, () => onOpenChange(false));
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Backdrop
          className={cn(
            "fixed inset-0 z-50 bg-black/40 lg:hidden",
            "transition-opacity duration-(--duration-state) ease-(--ease-out-quart)",
            "data-starting-style:opacity-0 data-ending-style:opacity-0",
          )}
        />
        <DialogPrimitive.Popup
          // Base UI sets `role="dialog"` and makes the rest of the page inert
          // while open (`modal`, on by default). `aria-modal` is stated on top of
          // that — redundant with inert, but it is the attribute a reviewer asked
          // for by name and it costs a hint, not a behaviour.
          aria-modal="true"
          className={cn(
            "fixed inset-y-0 left-0 z-50 flex w-[264px] flex-col bg-cover shadow-overlay outline-none lg:hidden",
            "transition-transform duration-(--duration-state) ease-(--ease-out-quart)",
            "data-starting-style:-translate-x-full data-ending-style:-translate-x-full",
          )}
        >
          <DialogPrimitive.Title className="sr-only">Workspace navigation</DialogPrimitive.Title>
          <SidebarNav onNavigate={() => onOpenChange(false)} />
        </DialogPrimitive.Popup>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
