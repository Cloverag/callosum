"use client";

import { useSyncExternalStore } from "react";

/** The colour combinations. "midnight" is the one in `globals.css`; the others are in `palettes.css`. */
export const PALETTES = [
  { id: "midnight", label: "Midnight" },
  { id: "pine", label: "Pine" },
  { id: "claret", label: "Claret" },
  { id: "marigold", label: "Marigold" },
  { id: "graphite", label: "Graphite" },
] as const;
export type Palette = (typeof PALETTES)[number]["id"];

export const MEMO = [["3d", "3-D"], ["2d", "2-D"], ["off", "Hidden"]] as const;
export type MemoLook = (typeof MEMO)[number][0];

const DEFAULTS = { palette: "midnight", memo: "3d" };
const CHANGED = "meridian:look";
export const lookKey = (name: keyof typeof DEFAULTS) => `meridian.${name}`;

/** A taste, not a record: it stays on this device, and it is written on <html> so the styles can read it. */
export function setLook(name: keyof typeof DEFAULTS, value: string) {
  const standard = value === DEFAULTS[name];
  if (standard) delete document.documentElement.dataset[name];
  else document.documentElement.dataset[name] = value;
  try {
    if (standard) localStorage.removeItem(lookKey(name));
    else localStorage.setItem(lookKey(name), value);
  } catch {
    /* Private mode: it holds for this page. */
  }
  window.dispatchEvent(new Event(CHANGED));
}

const watch = (changed: () => void) => {
  window.addEventListener(CHANGED, changed);
  return () => window.removeEventListener(CHANGED, changed);
};

function useLook(name: keyof typeof DEFAULTS) {
  return useSyncExternalStore(watch, () => document.documentElement.dataset[name] ?? DEFAULTS[name], () => DEFAULTS[name]);
}
export const usePalette = () => useLook("palette") as Palette;
export const useMemoLook = () => useLook("memo") as MemoLook;
