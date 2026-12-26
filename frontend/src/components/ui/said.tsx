"use client";

import { useEffect, useState } from "react";
import { Check } from "lucide-react";

/** "Decision added.": what just happened, for everybody to see and hear. It goes by itself after a few seconds. */
export function Said({ children }: { children: string }) {
  const [gone, setGone] = useState("");
  useEffect(() => {
    if (!children) return;
    const t = setTimeout(() => setGone(children), 6000);
    return () => clearTimeout(t);
  }, [children]);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-6 z-40 flex justify-center">
      {children && gone !== children && (
        <p className="rise-in flex items-center gap-2 rounded-(--radius-control) bg-cover px-4 py-3 text-sm font-medium text-cover-foreground shadow-overlay">
          <Check className="size-4 shrink-0 text-ribbon" aria-hidden />
          <span>{children}</span>
        </p>
      )}
    </div>
  );
}
