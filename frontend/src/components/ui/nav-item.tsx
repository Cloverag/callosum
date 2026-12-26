import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** A line of the sidebar. The page you are on is marked with the ribbon, as in a bound book. */
export function NavItem({ href, label, icon: Icon, active = false }: { href: string; label: string; icon: LucideIcon; active?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "relative flex items-center gap-3 rounded-(--radius-control) px-3 py-1.5 text-sm transition-colors duration-(--duration-hover)",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ribbon",
        active
          ? "bg-cover-raised font-semibold text-cover-foreground before:absolute before:inset-y-1.5 before:left-0 before:w-1 before:rounded-full before:bg-ribbon"
          : "text-cover-muted hover:bg-cover-raised hover:text-cover-foreground",
      )}
    >
      <Icon className={cn("size-4 shrink-0", active && "text-ribbon")} aria-hidden />
      <span className="truncate">{label}</span>
    </Link>
  );
}
