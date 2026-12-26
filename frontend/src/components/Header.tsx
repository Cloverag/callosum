"use client";

import { useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { Menu, PanelRightOpen } from "lucide-react";
import { formatDayFull } from "@/lib/calendar";
import { cn } from "@/lib/utils";
import { MemoFlat } from "./memo";
import { MeridianMark } from "./meridian-mark";
import { SectionTabs } from "./section-tabs";
import { Button } from "./ui/button";

const never = () => () => {};

/** Read in the browser: the page is built on another day, and perhaps in another time zone. */
function TodayDate() {
  return <p className="text-sm text-muted-foreground max-lg:hidden">{useSyncExternalStore(never, () => formatDayFull(new Date()), () => "")}</p>;
}

/** The pages of this place, and the way to ask. */
export default function Header({ onMenuClick, onAskClick, askOpen = false }: {
  onMenuClick?: () => void;
  onAskClick?: () => void;
  askOpen?: boolean;
}) {
  const pathname = usePathname();
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-3 sm:px-8 lg:min-h-16 lg:flex-nowrap lg:py-3">
      <button
        type="button"
        onClick={onMenuClick}
        aria-label="Open navigation"
        className="-ml-2 grid size-11 shrink-0 place-items-center rounded-(--radius-control) text-foreground transition-colors duration-(--duration-hover) hover:bg-surface-sunken focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus lg:hidden"
      >
        <Menu className="size-5" aria-hidden />
      </button>
      <span className="flex items-center gap-2 text-base font-bold tracking-[-0.02em] text-foreground lg:hidden">
        <MeridianMark className="size-5 text-accent-emphasis" />
        Meridian
      </span>
      {/* On a line of its own where the button and the tabs do not fit side by side. */}
      <SectionTabs className="max-lg:order-last max-lg:-mx-4 max-lg:w-screen max-lg:px-4 lg:-ml-3" />
      {pathname === "/dashboard" && <TodayDate />}
      {/* Gone while the panel stands beside the page: the panel has its own way to close. */}
      <Button data-opens-ask variant="secondary" onClick={onAskClick} aria-expanded={askOpen} title="Ask Meridian (Ctrl+J)" className={cn("ml-auto", askOpen && "xl:hidden")}>
        <MemoFlat face className="-ml-1 h-[1.125rem] w-auto" />
        Ask Meridian
        <PanelRightOpen className="max-sm:hidden" aria-hidden />
      </Button>
    </header>
  );
}
