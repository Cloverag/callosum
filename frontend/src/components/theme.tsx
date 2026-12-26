"use client";

import * as React from "react";
import { Segmented } from "@/components/ui/segmented";

export type Theme = "light" | "dark" | "system";

export const THEME_KEY = "meridian.theme";

/**
 * Runs before first paint, from a <script> in <head>.
 *
 * Without it the document renders with the light tokens, then the stored choice
 * applies on hydration and the whole page flips — the flash of wrong theme. It
 * has to be inline and synchronous for that reason: any deferred or bundled
 * script is already too late.
 *
 * "system" deliberately writes NO attribute, so `prefers-color-scheme` decides.
 * Stamping `data-theme="light"` for it would freeze the page in light mode and
 * stop it following the OS, which is not what the user asked for.
 */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");if(t==="dark"||t==="light"){document.documentElement.setAttribute("data-theme",t)}}catch(e){}})()`;

function apply(theme: Theme) {
  const root = document.documentElement;
  if (theme === "system") root.removeAttribute("data-theme");
  else root.setAttribute("data-theme", theme);
  try {
    if (theme === "system") window.localStorage.removeItem(THEME_KEY);
    else window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    /* Private mode: the choice still applies for this page, it just will not persist. */
  }
}

const OPTIONS = [["light", "Light"], ["dark", "Dark"], ["system", "Same as this device"]] as const;

/**
 * Three states, not two — "system" is a real choice and has to be reachable, or
 * a user who once pressed Dark can never get back to following their OS.
 *
 * A segmented control rather than a cycling icon button: with three states, a
 * single toggle makes you press it up to twice to reach a known one, and never
 * tells you which state you are in without decoding the icon.
 *
 * No transition on the swap. The theme is chrome the user changes deliberately
 * and rarely, and cross-fading thousands of elements is both expensive and the
 * kind of motion that reads as lag rather than polish.
 */
export function ThemeToggle() {
  const [theme, setTheme] = React.useState<Theme>("system");

  React.useEffect(() => {
    try {
      const stored = window.localStorage.getItem(THEME_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- pre-existing, left as-is: reads localStorage after hydration; the server render has none.
      if (stored === "dark" || stored === "light") setTheme(stored);
    } catch {
      /* nothing stored is a valid state — "system" is already the default */
    }
  }, []);

  function choose(next: Theme) {
    setTheme(next);
    apply(next);
  }

  return (
    <Segmented label="Colour theme" options={OPTIONS} value={theme} onChange={choose} />
  );
}
