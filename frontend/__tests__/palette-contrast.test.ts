/**
 * @jest-environment node
 *
 * The palette's contrast claims, made checkable.
 *
 * `DESIGN.md` and `rules.md` §4 state specific measured figures — "worst pairing in
 * the system is 5.62:1", "zero failures across 7 inks x 9 surfaces", "16.55:1 on
 * white". Until this file existed, nothing held them: the palette was *generated*
 * correctly and then documented, and any later token edit could silently falsify
 * the prose while every test stayed green.
 *
 * `rules.md` §2 calls a palette "exactly the kind of thing §2 means by a measured
 * claim". This is that measurement, run on every push, in the same idiom as
 * `test_no_raw_cypher.py` and `test_migration_immutability.py`: a documented
 * invariant becomes an enforced one.
 *
 * If a number here fails, do NOT relax the assertion to match the code. The
 * assertion is what the design doc promises a reader. Fix the token, or amend
 * DESIGN.md under a date and change the assertion in the same commit.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PALETTES as OFFERED } from "@/lib/look";

const CSS = readFileSync(join(__dirname, "..", "src", "app", "globals.css"), "utf8");

// --------------------------------------------------------------------------
// Parsing
// --------------------------------------------------------------------------

/** Extract a `selector { ... }` body by brace matching, so nested rules cannot truncate it. */
function block(selector: string): string {
  const start = CSS.indexOf(selector);
  if (start === -1) throw new Error(`selector not found in globals.css: ${selector}`);
  const open = CSS.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < CSS.length; i++) {
    if (CSS[i] === "{") depth++;
    else if (CSS[i] === "}") {
      depth--;
      if (depth === 0) return CSS.slice(open + 1, i);
    }
  }
  throw new Error(`unbalanced braces after ${selector}`);
}

/** `--name: #hex` pairs. Several tokens share a line in this file, so the regex is global. */
function tokens(body: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/--([a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,8})\s*;/g)) {
    out[m[1]] = m[2].toLowerCase();
  }
  return out;
}

// --------------------------------------------------------------------------
// WCAG 2.2 relative luminance and contrast
// --------------------------------------------------------------------------

function rgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function luminance([r, g, b]: [number, number, number]): number {
  const chan = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
}

function contrast(a: string | [number, number, number], b: string | [number, number, number]): number {
  const la = luminance(typeof a === "string" ? rgb(a) : a);
  const lb = luminance(typeof b === "string" ? rgb(b) : b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// --------------------------------------------------------------------------
// The declared matrix — 7 inks x 9 surfaces, per DESIGN.md
// --------------------------------------------------------------------------

/**
 * `subtle-foreground` is absent because it is for the neutral surfaces only, and is held
 * to 4.5:1 on those in its own test. `memory-soft` is absent because it is a graphic
 * (3.90:1), never text. Adding either here would test a promise the design never made.
 */
const INKS = [
  "foreground",
  "muted-foreground",
  "accent-emphasis",
  "success-emphasis",
  "warning-emphasis",
  "danger-emphasis",
  "memory-emphasis",
] as const;

const SURFACE_TOKENS = [
  "surface",
  "surface-elevated",
  "surface-raised",
  "surface-alt",
  "surface-sunken",
  "accent-subtle",
  "success-subtle",
  "warning-subtle",
  "danger-subtle",
  "memory-subtle",
] as const;

/** DESIGN.md's floor for every ink on every surface it can occupy. */
const INK_FLOOR = 5.5;

const LIGHT = tokens(block(":root {"));
const DARK_MEDIA = tokens(block(':root:not([data-theme="light"])'));
const DARK_EXPLICIT = tokens(block(':root[data-theme="dark"]'));

function uniqueSurfaces(t: Record<string, string>): string[] {
  return [...new Set(SURFACE_TOKENS.map((s) => t[s]).filter(Boolean))];
}

function matrix(t: Record<string, string>) {
  const rows: { ink: string; surface: string; ratio: number }[] = [];
  for (const ink of INKS) {
    for (const surface of uniqueSurfaces(t)) {
      rows.push({ ink, surface, ratio: contrast(t[ink], surface) });
    }
  }
  return rows;
}

describe("palette — the light theme's declared figures", () => {
  it("declares nine unique surfaces, as DESIGN.md claims", () => {
    expect(uniqueSurfaces(LIGHT)).toHaveLength(9);
  });

  it("clears the 5.5:1 floor for all 7 inks on all 9 surfaces", () => {
    const failures = matrix(LIGHT)
      .filter((r) => r.ratio < INK_FLOOR)
      .map((r) => `${r.ink} on ${r.surface} = ${round2(r.ratio)}:1`);
    expect(failures).toEqual([]);
    expect(matrix(LIGHT)).toHaveLength(INKS.length * 9);
  });

  it("has a worst pairing of 5.62:1 — the figure DESIGN.md publishes", () => {
    const worst = Math.min(...matrix(LIGHT).map((r) => r.ratio));
    expect(round2(worst)).toBeCloseTo(5.62, 1);
  });

  it.each([
    ["foreground on white", "foreground", "#ffffff", 16.55],
    ["muted-foreground on white", "muted-foreground", "#ffffff", 7.33],
    ["accent-emphasis on white", "accent-emphasis", "#ffffff", 8.9],
    ["foreground on the highlighter", "foreground", "#dbcaff", 10.96],
    ["memory-emphasis on white", "memory-emphasis", "#ffffff", 7],
  ])("matches the published figure: %s", (_label, ink, surface, expected) => {
    expect(round2(contrast(LIGHT[ink], surface))).toBeCloseTo(expected, 1);
  });

  it("keeps the two fills that carry a label above 4.5:1", () => {
    // accent takes a white label; amber is the one fill with a DARK label, because
    // an amber dark enough to hold white text has stopped reading as amber.
    expect(round2(contrast(LIGHT["accent"], LIGHT["accent-foreground"]))).toBeCloseTo(9.34, 1);
    expect(round2(contrast(LIGHT["warning"], LIGHT["warning-foreground"]))).toBeCloseTo(6.34, 1);
  });

  it("keeps memory-soft above the 3:1 graphic floor and below body-text use", () => {
    const ratio = contrast(LIGHT["memory-soft"], "#ffffff");
    expect(ratio).toBeGreaterThanOrEqual(3.0);
    expect(round2(ratio)).toBeCloseTo(3.9, 1);
  });
});

describe("palette — the dark theme's declared figures", () => {
  const BASE_SURFACES = ["surface", "surface-elevated", "surface-raised", "surface-alt"] as const;

  it.each([["light", LIGHT], ["dark", DARK_EXPLICIT]])("keeps small labels at 4.5:1 on every neutral surface (%s)", (_theme, t) => {
    for (const surface of [...BASE_SURFACES, "surface-sunken"])
      expect(contrast(t["subtle-foreground"], t[surface])).toBeGreaterThanOrEqual(4.5);
  });

  it("declares nine unique surfaces", () => {
    expect(uniqueSurfaces(DARK_EXPLICIT)).toHaveLength(9);
  });

  it("clears the WCAG 2.2 AA floor for all 7 inks on all 9 surfaces", () => {
    const failures = matrix(DARK_EXPLICIT)
      .filter((r) => r.ratio < 4.5)
      .map((r) => `${r.ink} on ${r.surface} = ${round2(r.ratio)}:1`);
    expect(failures).toEqual([]);
  });

  it("has a worst pairing of 5.29:1 — the figure DESIGN.md publishes", () => {
    const worst = Math.min(...matrix(DARK_EXPLICIT).map((r) => r.ratio));
    expect(round2(worst)).toBeCloseTo(5.29, 1);
  });
});

describe("palette — the two dark blocks cannot drift apart", () => {
  /**
   * Dark is declared twice on purpose: once under `prefers-color-scheme` for the
   * default "system" setting, once under `[data-theme="dark"]` so an explicit
   * toggle wins. They must stay identical — a token edited in one block and not
   * the other produces a theme that changes appearance depending on how the user
   * arrived at it, which no screenshot review would catch.
   */
  it("declares the same token set in both dark blocks", () => {
    expect(Object.keys(DARK_EXPLICIT).sort()).toEqual(Object.keys(DARK_MEDIA).sort());
  });

  it("declares the same value for every token in both dark blocks", () => {
    const drift = Object.keys(DARK_EXPLICIT)
      .filter((k) => DARK_EXPLICIT[k] !== DARK_MEDIA[k])
      .map((k) => `--${k}: ${DARK_MEDIA[k]} (media) vs ${DARK_EXPLICIT[k]} (data-theme)`);
    expect(drift).toEqual([]);
  });

  it("covers every token the light theme declares", () => {
    const missing = Object.keys(LIGHT).filter((k) => !(k in DARK_EXPLICIT));
    expect(missing).toEqual([]);
  });
});

describe("the cover and the people", () => {
  it.each([["light", LIGHT], ["dark", DARK_EXPLICIT]])("keep their words readable (%s)", (_theme, t) => {
    for (const ground of ["cover", "cover-raised"]) {
      expect(contrast(t["cover-foreground"], t[ground])).toBeGreaterThanOrEqual(7);
      expect(contrast(t["cover-muted"], t[ground])).toBeGreaterThanOrEqual(5.5);
      expect(contrast(t["ribbon"], t[ground])).toBeGreaterThanOrEqual(5.5);
    }
    for (const n of [1, 2, 3, 4, 5]) expect(contrast(t["person-foreground"], t[`person-${n}`])).toBeGreaterThanOrEqual(4.5);
  });
});

describe("the other colour combinations", () => {
  const PALETTES = readFileSync(join(__dirname, "..", "src", "app", "palettes.css"), "utf8");
  const chosen = [...PALETTES.matchAll(/\[data-palette="(\w+)"\]:is\(:root, span\) \{([^}]*)\}/g)].flatMap(([, name, body]) => {
    const light = { ...LIGHT, ...tokens(body) };
    const dark = { ...DARK_EXPLICIT, ...tokens(body) };
    for (const [, token, a, b] of body.matchAll(/--([a-z-]+): light-dark\((#\w{6}), (#\w{6})\)/g)) {
      light[token] = a;
      dark[token] = b;
    }
    return [[name, "light", light, INK_FLOOR], [name, "dark", dark, 4.5]] as const;
  });

  it("are the ones the reader is offered", () => {
    expect([...new Set(chosen.map(([name]) => name))]).toEqual(OFFERED.map((p) => p.id).filter((id) => id !== "midnight"));
  });

  it.each(chosen)("%s, %s: everything stays as easy to read", (_name, _theme, t, floor) => {
    expect(matrix(t).filter((r) => r.ratio < floor)).toEqual([]);
    for (const s of ["surface", "surface-elevated", "surface-raised", "surface-alt", "surface-sunken"]) expect(contrast(t["subtle-foreground"], t[s])).toBeGreaterThanOrEqual(4.5);
    for (const fill of ["accent", "accent-hover"]) expect(contrast(t["accent-foreground"], t[fill])).toBeGreaterThanOrEqual(4.5);
    for (const ground of ["cover", "cover-raised"]) {
      expect(contrast(t["cover-foreground"], t[ground])).toBeGreaterThanOrEqual(7);
      for (const ink of ["cover-muted", "ribbon"]) expect(contrast(t[ink], t[ground])).toBeGreaterThanOrEqual(5.5);
    }
    expect(contrast(t["foreground"], t["mark"])).toBeGreaterThanOrEqual(6.9);
  });

  it("change no colour that carries a meaning", () => {
    expect(PALETTES).not.toMatch(/--(success|warning|danger|memory|mark|chart)/);
  });
});

describe("the highlighter", () => {
  it.each([["light", LIGHT], ["dark", DARK_EXPLICIT]])("keeps the words under it easy to read (%s)", (_theme, t) => {
    expect(contrast(t["foreground"], t["mark"])).toBeGreaterThanOrEqual(6.9);
  });

  it("is the only gradient, and a flat one", () => {
    const css = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
    // A mask paints nothing: it fades the tabs out at the edge of a small screen. A select's arrow is two strokes.
    expect(css.replace(/mask-image:[^;]*;/g, "").replace(/\nselect \{[^}]*\}/, "").match(/\w+-gradient\([^;]*/g)).toEqual([expect.stringMatching(/^linear-gradient\(var\(--mark\), var\(--mark\)\)/)]);
  });

  it("is drawn only where the words were found: by Passage, which asks, and by SourceText, which looks", () => {
    const src = join(__dirname, "..", "src");
    const users = readdirSync(src, { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".tsx") && /mark-found|bg-mark/.test(readFileSync(join(src, f), "utf8")))
      .map((f) => f.replaceAll("\\", "/"));
    expect(users).toEqual(["components/source-text.tsx", "components/ui/passage.tsx"]);
  });
});
