/**
 * @jest-environment node
 *
 * Edge evidence is reachable by hover/tap and, for keyboard, through the
 * evidence panel — not by putting ~40 edges in the tab order (#211).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (file: string) => readFileSync(join(__dirname, "../src/app/memory", file), "utf8");

describe("edge evidence has a keyboard path (#211)", () => {
  it("keeps edges out of the tab order", () => {
    expect(read("knowledge-graph.tsx")).toContain("edgesFocusable={false}");
  });

  it("tells keyboard users the panel is the path", () => {
    const panel = read("evidence-panel.tsx");
    expect(panel).toMatch(/Tab to an entity/);
    expect(panel).toMatch(/this panel is the keyboard path/);
  });
});
