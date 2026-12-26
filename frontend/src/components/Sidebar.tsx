"use client";

import { usePathname } from "next/navigation";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import {
  CalendarDays, ClipboardList, Combine, FileText, FolderOpen, Gavel, Highlighter, ListTodo, NotebookPen, Presentation,
  ScrollText, Settings, Stamp, Sun, Users, Waypoints, type LucideIcon,
} from "lucide-react";
import { LAST_PAGES, PAGE_GROUPS } from "@/lib/pages";
import { cn } from "@/lib/utils";
import { MeridianMark } from "./meridian-mark";
import { NavItem } from "./ui/nav-item";

const ICONS: Record<string, LucideIcon> = {
  "/dashboard": Sun, "/prepare": ClipboardList, "/calendar": CalendarDays, "/meetings": Presentation, "/packs": FolderOpen,
  "/notes": NotebookPen, "/minutes": ScrollText, "/decisions": Gavel, "/resolutions": Stamp, "/commitments": ListTodo,
  "/documents": FileText, "/memory": Waypoints, "/facts": Highlighter, "/entity-conflicts": Combine,
  "/people": Users, "/settings": Settings,
};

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
        <MeridianMark className="size-6 text-ribbon" />
        <span className="text-xl font-bold tracking-[-0.02em] text-cover-foreground">Meridian</span>
      </div>

      <nav aria-label="Workspace" className="flex flex-1 flex-col overflow-y-auto px-3 pb-3" onClick={onNavigate}>
        {PAGE_GROUPS.map((group) => (
          <div key={group.label ?? "home"} className={group.label ? "mt-5" : "mt-1"}>
            {group.label && (
              <div className="px-3 pb-1 text-xs text-cover-muted">
                {group.label}
              </div>
            )}
            <div className="space-y-0.5">
              {group.items.map((item) => (
                <NavItem key={item.href} {...item} icon={ICONS[item.href]} active={isActive(item.href)} />
              ))}
            </div>
          </div>
        ))}
        <div className="mt-auto space-y-0.5 pt-6">
          {LAST_PAGES.map((item) => (
            <NavItem key={item.href} {...item} icon={ICONS[item.href]} active={isActive(item.href)} />
          ))}
        </div>
      </nav>

    </>
  );
}

/** The sidebar, from `lg` up. Below it `MobileNav` shows the same list in a drawer. */
export default function Sidebar() {
  return (
    <aside aria-label="Sidebar" className="hidden h-full w-[232px] shrink-0 flex-col lg:flex">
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
