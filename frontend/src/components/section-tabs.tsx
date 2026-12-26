"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { isAt, placeOf } from "@/lib/pages";
import { cn } from "@/lib/utils";

/** The pages of the place you are in. Nothing where there is only one. */
export function SectionTabs({ className }: { className?: string }) {
  const pathname = usePathname();
  const place = placeOf(pathname);
  if (!place || place.pages.length < 2) return null;
  return (
    <nav aria-label={place.label} className={cn("flex min-w-0 gap-1 overflow-x-auto tabs-fade", className)}>
      {place.pages.map(({ href, label }) => {
        const here = isAt(href, pathname);
        return (
          <Link
            key={href}
            // On a phone the tab you are on can start beyond the edge.
            ref={here ? (tab) => tab?.scrollIntoView?.({ block: "nearest", inline: "center" }) : undefined}
            href={href}
            prefetch
            aria-current={here ? "page" : undefined}
            className={cn(
              "shrink-0 rounded-(--radius-control) px-3 py-2 text-sm max-lg:py-3 whitespace-nowrap transition-colors duration-(--duration-hover)",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus",
              here ? "bg-surface-raised font-semibold text-foreground" : "text-muted-foreground hover:bg-surface-sunken hover:text-foreground",
            )}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
