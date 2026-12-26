import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * What a reader who asked for no motion gets. All motion here is CSS, so one global rule
 * switches it off; a script that animates would escape it, so there is no library for that.
 */

const ROOT = join(__dirname, "..");

describe("reduced motion", () => {
  it("has no animation library for the rule to miss", () => {
    const { dependencies } = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(Object.keys(dependencies).filter((d) => /motion|gsap|spring/.test(d))).toEqual([]);
  });

  it("ends every CSS animation and transition at once, loading loops included", () => {
    const css = readFileSync(join(ROOT, "src", "app", "globals.css"), "utf8");
    const rule = /@media \(prefers-reduced-motion: reduce\) \{\s*\*,\s*\*::before,\s*\*::after \{([^}]*)\}/.exec(css);
    for (const line of [
      "animation-duration: 0.01ms !important",
      "animation-iteration-count: 1 !important",
      "transition-duration: 0.01ms !important",
      "scroll-behavior: auto !important",
    ])
      expect(rule?.[1]).toContain(line);
  });
});
