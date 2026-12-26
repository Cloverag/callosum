"use client";

import { usePathname } from "next/navigation";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "@/lib/utils";
import { NavItem } from "./ui/nav-item";

// Grouped by the meeting lifecycle (plan → record → remember) so a founder scans
// four short groups instead of thirteen flat links. Order inside each group is
// the FR-EXEC-02 chain: decision → resolution → commitment.
const groups = [
  { label: null, items: [{ href: "/dashboard", label: "Today" }] },
  {
    label: "Prepare",
    items: [
      { href: "/prepare", label: "Prepare meeting" },
      { href: "/calendar", label: "Calendar" },
      { href: "/meetings", label: "Meetings" },
      { href: "/packs", label: "Board packs" },
    ],
  },
  {
    label: "Record",
    items: [
      { href: "/notes", label: "Meeting notes" },
      { href: "/minutes", label: "Minutes" },
      { href: "/decisions", label: "Decisions" },
      { href: "/resolutions", label: "Resolutions" },
      { href: "/commitments", label: "Commitments" },
    ],
  },
  {
    label: "Memory",
    items: [
      { href: "/documents", label: "Documents" },
      { href: "/memory", label: "Institutional Memory" },
      { href: "/facts", label: "Facts to approve" },
      { href: "/entity-conflicts", label: "Duplicate names" },
    ],
  },
];
const people = { href: "/people", label: "People" };
const settings = { href: "/settings", label: "Settings" };

// The Meridian mark: a globe and the line of reference the product is named for.
function MeridianMark() {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="text-accent-emphasis" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3c3.4 2.5 3.4 15.5 0 18" />
      <line x1="3" y1="12" x2="21" y2="12" opacity="0.5" />
    </svg>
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
  const isActive = (href: string) => pathname === href || pathname.startsWith(href + "/");
  return (
    <>
      <div className="flex h-16 shrink-0 items-center gap-2 px-6">
        <MeridianMark />
        <span className="text-lg font-semibold tracking-[-0.02em] text-foreground">Meridian</span>
      </div>

      <nav aria-label="Workspace" className="flex flex-1 flex-col overflow-y-auto px-3 pb-3" onClick={onNavigate}>
        {groups.map((group) => (
          <div key={group.label ?? "home"} className={group.label ? "mt-5" : "mt-1"}>
            {group.label && (
              <div className="px-3 pb-1 text-xs text-subtle-foreground">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavItem key={item.href} {...item} active={isActive(item.href)} />
              ))}
            </div>
          </div>
        ))}
        <div className="mt-auto space-y-0.5 pt-6">
          <NavItem {...people} active={isActive(people.href)} />
          <NavItem {...settings} active={isActive(settings.href)} />
        </div>
      </nav>

    </>
  );
}

/** The sidebar, from `lg` up. Below it `MobileNav` shows the same list in a drawer. */
export default function Sidebar() {
  return (
    <aside aria-label="Sidebar" className="hidden h-full w-[220px] shrink-0 flex-col lg:flex">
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
            "fixed inset-y-0 left-0 z-50 flex w-[264px] flex-col bg-surface shadow-overlay outline-none lg:hidden",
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
