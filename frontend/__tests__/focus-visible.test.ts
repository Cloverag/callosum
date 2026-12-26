/**
 * @jest-environment node
 *
 * No control may lose its focus ring.
 *
 * The browser draws an outline on whatever has keyboard focus. The only way to lose it is to
 * remove it, so this looks at every class string that does and requires a ring in its place,
 * at full strength: at 40% alpha the ring falls below the 3:1 that WCAG 1.4.11 asks for.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SRC = join(__dirname, "..", "src");

/** Focused only by script, to say where the reader now is. Tab never stops on them. */
const SCRIPT_FOCUS_ONLY: Record<string, number> = {
  "app/entity-conflicts/page.tsx": 1, // the queue, after a card leaves it
  "app/notes/suggestion-item.tsx": 1, // the suggestion, after its form closes
  "app/packs/pack-builder.tsx": 2, // the item list, and the line that replaces it
  "app/prepare/agenda-editor.tsx": 2, // the same pair
  "components/AssistantRail.tsx": 1, // the drawer
  "components/Sidebar.tsx": 1, // the drawer
  "components/assistant/views.tsx": 1, // the line after the last fact
  "components/ui/dialog.tsx": 1, // the panel
  "components/vendor/select.tsx": 1, // an option: the highlight is a background
};

/** A class string that removes the outline, with the strings concatenated onto it. */
export function unringed(source: string): string[] {
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const strings = code.match(/(["`])(?:(?!\1)[^\\]|\\.)*\1(?:\s*[+,]\s*(["`])(?:(?!\2)[^\\]|\\.)*\2)*/g) ?? [];
  return strings.filter((s) => /\boutline-(none|hidden)\b/.test(s) && !/focus-visible:ring-2\b/.test(s));
}

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => f.endsWith(".tsx"))
  .map((f) => [f.replaceAll("\\", "/"), readFileSync(join(SRC, f), "utf8")] as const);

it("replaces every outline it removes with a ring", () => {
  const found = Object.fromEntries(files.map(([f, src]) => [f, unringed(src).length] as const).filter(([, n]) => n > 0));
  expect(found).toEqual(SCRIPT_FOCUS_ONLY);
});

it("draws the ring at full strength", () => {
  // vendor/button.tsx is generated and nothing renders it.
  const faint = files.filter(([f]) => f !== "components/vendor/button.tsx").flatMap(([f, src]) => (src.match(/focus-visible:ring-(?!2|offset)[a-z-]+\/\d+/g) ?? []).map((c) => `${f}: ${c}`));
  expect(faint).toEqual([]);
});

it("can fail", () => {
  expect(unringed('<a className="px-2 focus-visible:outline-none" />')).toHaveLength(1);
  expect(unringed('cn("outline-none", "focus-visible:ring-2 focus-visible:ring-focus")')).toHaveLength(0);
});

it("does not switch outlines off globally", () => {
  for (const sheet of ["globals.css", "shadcn-compat.css"])
    expect(readFileSync(join(SRC, "app", sheet), "utf8")).not.toMatch(/outline\s*:\s*(none|0)/);
});
