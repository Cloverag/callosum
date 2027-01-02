"use client";

import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

/** More than anybody reads at once. Drawing a thousand rows held the page up. */
const FIRST = 30;

/** The first rows of a long list, and the button that shows the rest. The button is null for a short one. */
export function useFirst<T>(rows: T[]): [T[], ReactNode] {
  const [all, setAll] = useState(false);
  return [
    all ? rows : rows.slice(0, FIRST),
    rows.length > FIRST ? (
      <Button size="sm" variant="secondary" className="mt-3" onClick={() => setAll(!all)}>{all ? `Show the first ${FIRST}` : `Show all ${rows.length}`}</Button>
    ) : null,
  ];
}
