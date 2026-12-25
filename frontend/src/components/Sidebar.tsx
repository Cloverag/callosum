"use client";

import { usePathname } from "next/navigation";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { LayoutDashboard, CalendarDays, Users, FileText, Gavel, Scale, ClipboardCheck, ClipboardList, Briefcase, ScrollText, Network, NotebookPen, GitMerge, ListChecks, Settings, Contact } from "lucide-react";
import { cn } from "@/lib/utils";
import { NavItem } from "./ui/nav-item";

// Grouped by the meeting lifecycle (plan → record → remember) so a founder scans
// four short groups instead of thirteen flat links. Order inside each group is
// the FR-EXEC-02 chain: decision → resolution → commitment.
const groups = [
  { label: null, items: [{ href: "/dashboard", label: "Dashboard", icon: <LayoutDashboard /> }] },
  {
    label: "Prepare",
    items: [
      { href: "/prepare", label: "Prepare meeting", icon: <ClipboardList /> },
      { href: "/calendar", label: "Calendar", icon: <CalendarDays /> },
      { href: "/meetings", label: "Meetings", icon: <Users /> },
      { href: "/packs", label: "Board packs", icon: <Briefcase /> },
    ],
  },
  {
    label: "Record",
    items: [
      { href: "/notes", label: "Meeting notes", icon: <NotebookPen /> },
      { href: "/minutes", label: "Minutes", icon: <ScrollText /> },
      { href: "/decisions", label: "Decisions", icon: <Gavel /> },
      { href: "/resolutions", label: "Resolutions", icon: <Scale /> },
      { href: "/commitments", label: "Commitments", icon: <ClipboardCheck /> },
    ],
  },
  {
    label: "Memory",
    items: [
      { href: "/documents", label: "Documents", icon: <FileText /> },
      { href: "/memory", label: "Institutional Memory", icon: <Network /> },
      { href: "/facts", label: "Facts to approve", icon: <ListChecks /> },
      { href: "/entity-conflicts", label: "Duplicate names", icon: <GitMerge /> },
    ],
  },
];
const people = { href: "/people", label: "People", icon: <Contact /> };
const settings = { href: "/settings", label: "Settings", icon: <Settings /> };

// The Meridian mark: a wireframe globe with a highlighted meridian — the line of
// reference the product is named for. Thin stroke on a solid blue tile.
function MeridianMark() {
  return (
    <span className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-accent text-accent-foreground shadow-card">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <circle cx="12" cy="12" r="8.5" />
        <path d="M12 3.5c-3.2 2.4-3.2 14.6 0 17" opacity="0.6" />
        <path d="M12 3.5c3.2 2.4 3.2 14.6 0 17" />
        <line x1="3.6" y1="12" x2="20.4" y2="12" opacity="0.6" />
      </svg>
    </span>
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
      <div className="flex h-16 items-center gap-2.5 px-4">
        <MeridianMark />
        <span className="text-base font-semibold tracking-tight text-foreground">Meridian</span>
      </div>

      <nav aria-label="Workspace" className="flex flex-1 flex-col overflow-y-auto px-3 pb-3" onClick={onNavigate}>
        {groups.map((group) => (
          <div key={group.label ?? "home"} className={group.label ? "mt-4" : "mt-2"}>
            {group.label && (
              <div className="px-2.5 pb-1.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-subtle-foreground">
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
        <div className="mt-auto border-t border-border pt-3">
          <NavItem {...people} active={isActive(people.href)} />
          <NavItem {...settings} active={isActive(settings.href)} />
        </div>
      </nav>

      {/*
        The account block that sat here is gone. It read "Alex Chen · Founder & CEO"
        with an "AC" avatar — hard-coded, and nobody's actual session. Once the header
        began showing the real principal from `/auth/context`, the contradiction was
        visible on one screen: the sidebar named one person while the header named
        whoever had signed in.

        It was also a `<button>` with no handler, carrying a chevron that implied an
        account switcher the product does not have.

        Not replaced with the real identity, because the header already shows it.
        Naming the signed-in principal twice invites the two to disagree again the
        moment one of them is changed.
      */}
    </>
  );
}

/**
 * The static rail. Unchanged at `lg` and up — same `w-[248px]` column, same
 * border, same surface. Below `lg` it is `hidden` and `MobileNav` takes over;
 * this is the only breakpoint in the shell and the desktop layout is byte-for-
 * byte what it was.
 */
export default function Sidebar() {
  return (
    <aside aria-label="Sidebar" className="hidden h-full w-[248px] shrink-0 flex-col border-r border-border bg-surface-elevated lg:flex">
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
            "fixed inset-0 z-50 bg-black/40 backdrop-blur-sm lg:hidden",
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
            "fixed inset-y-0 left-0 z-50 flex w-[248px] flex-col border-r border-border bg-surface-elevated outline-none lg:hidden",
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
