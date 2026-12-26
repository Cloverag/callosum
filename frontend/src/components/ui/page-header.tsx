import * as React from "react";
import { cn } from "@/lib/utils";

/** The page's one `h1`, its name in the browser tab, and its controls. */
export function PageHeader({ title, tab = title, description, actions, below = false }: {
  title: string;
  /** The tab's name, when the heading is a sentence. */
  tab?: string;
  description?: string;
  actions?: React.ReactNode;
  /** On a phone, the controls come after the description: there are too many to stand beside the title. */
  below?: boolean;
}) {
  return (
    // Wraps by the room there is, not by the window: the assistant can take 368px of it.
    <div className="flex flex-wrap items-center justify-between gap-4">
      <title>{`${tab} · Meridian`}</title>
      <div className="min-w-0 flex-[1_1_11rem]">
        <h1 className="text-[1.75rem] font-bold leading-tight tracking-[-0.03em] text-balance text-foreground sm:text-4xl">{title}</h1>
      </div>
      {actions && (
        <div className={cn("flex flex-wrap items-center gap-2", below && "max-sm:order-last max-sm:w-full max-sm:[&>[role=status]]:w-full")}>{actions}</div>
      )}
      {/* Under both, so on a phone the button stays beside the title. */}
      {description && <div className="-mt-2 w-full"><p className="max-w-prose text-sm text-pretty text-muted-foreground">{description}</p></div>}
    </div>
  );
}
