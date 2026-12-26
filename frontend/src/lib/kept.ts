import { useState } from "react";
import { useSession } from "@/components/session-gate";

/**
 * Text somebody typed and has not saved, kept when they leave the page by Back or a link. In this
 * tab's memory only: it may be confidential, so it is never written to the browser's storage, and it
 * is kept under the person who typed it and the workspace it is for, so nobody else opens it.
 */
const drafts = new Map<string, unknown>();

/** For tests: a draft outlives its page on purpose, and would reach the next test too. */
export const forgetDrafts = () => drafts.clear();

export function useKept<T>(name: string, start: T): { value: T; set: (next: T) => void; forget: () => void; wasKept: boolean } {
  const who = useSession()?.context;
  const key = `${who?.workspace_id}:${who?.principal_id}:${name}`;
  const [wasKept] = useState(() => drafts.has(key));
  const [value, setValue] = useState<T>(() => (drafts.has(key) ? (drafts.get(key) as T) : start));
  return {
    value,
    wasKept,
    set: (next) => {
      drafts.set(key, next);
      setValue(next);
    },
    forget: () => void drafts.delete(key),
  };
}
