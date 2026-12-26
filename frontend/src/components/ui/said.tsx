"use client";

import { useCallback, useEffect, useState } from "react";
import { Check } from "lucide-react";

export type Announcement = { text: string; n: number };

/** Each one counts, so the same words said twice are shown twice. */
export function useSaid(): [Announcement, (text: string) => void] {
  const [said, setSaid] = useState<Announcement>({ text: "", n: 0 });
  return [said, useCallback((text: string) => setSaid(({ n }) => ({ text, n: n + 1 })), [])];
}

/** "Decision added.": what just happened, for everybody to see and hear. It goes by itself after a few seconds. */
export function Said({ children: { text, n } }: { children: Announcement }) {
  const [gone, setGone] = useState(0);
  useEffect(() => {
    if (!text) return;
    const t = setTimeout(() => setGone(n), 6000);
    return () => clearTimeout(t);
  }, [text, n]);
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-6 z-40 flex justify-center">
      {text && gone !== n && (
        <p key={n} className="rise-in flex items-center gap-2 rounded-(--radius-control) bg-cover px-4 py-3 text-sm font-medium text-cover-foreground shadow-overlay">
          {!text.startsWith("Rejected") && <Check className="size-4 shrink-0 text-ribbon" aria-hidden />}
          <span>{text}</span>
        </p>
      )}
    </div>
  );
}
