import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** A line of the sidebar, marked with the ribbon where you are: `"page"` when it leads to this very page, `"true"` when to one beside it. */
export function NavItem({ href, label, icon: Icon, active }: { href: string; label: string; icon: LucideIcon; active?: "page" | "true" }) {
  return (
    <Link
      href={href}
      // Every page checks the session, so by default only its loading screen is fetched ahead, and each click waits for the rest.
      prefetch
      aria-current={active}
      className={cn(
        "relative flex items-center gap-3 rounded-(--radius-control) px-3 py-2.5 text-[0.9375rem] transition-colors duration-(--duration-hover)",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ribbon",
        active
          ? "bg-cover-raised font-semibold text-cover-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-1 before:rounded-full before:bg-ribbon"
          : "text-cover-muted hover:bg-cover-raised hover:text-cover-foreground",
      )}
    >
      <Icon className={cn("size-[1.125rem] shrink-0", active && "text-ribbon")} aria-hidden />
      <span className="truncate">{label}</span>
    </Link>
  );
}
