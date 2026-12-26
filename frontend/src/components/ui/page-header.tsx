import * as React from "react";

/** The page's one `h1`, its name in the browser tab, and its controls. */
export function PageHeader({ title, tab = title, description, actions }: {
  title: string;
  /** The tab's name, when the heading is a sentence. */
  tab?: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    // Wraps by the room there is, not by the window: the assistant can take 368px of it.
    <div className="flex flex-wrap items-start justify-between gap-4">
      <title>{`${tab} · Meridian`}</title>
      <div className="min-w-0 flex-[1_1_18rem]">
        <h1 className="text-2xl font-semibold leading-tight tracking-[-0.02em] text-balance text-foreground sm:text-[2rem]">{title}</h1>
        {description && <p className="mt-2 max-w-prose text-sm text-pretty text-muted-foreground">{description}</p>}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
