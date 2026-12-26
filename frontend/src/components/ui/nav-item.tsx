import Link from "next/link";
import { cn } from "@/lib/utils";

/** A line of the sidebar. The page you are on is a tab of the same sheet the page is made of. */
export function NavItem({ href, label, active = false }: { href: string; label: string; active?: boolean }) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "block truncate rounded-(--radius-control) px-3 py-1.5 text-sm transition-colors duration-(--duration-hover)",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus",
        active ? "bg-surface-raised font-semibold text-foreground" : "text-muted-foreground hover:bg-surface-sunken hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
}
