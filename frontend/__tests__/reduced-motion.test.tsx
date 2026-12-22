import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";

import { serve, stubBrowser } from "../test-support/server";
import EntityConflictsPage from "../src/app/entity-conflicts/page";
import { NeedsYou } from "../src/app/dashboard/needs-you";
import { AssistantRail } from "../src/components/AssistantRail";
import { SessionGate } from "../src/components/session-gate";
import { Gauge } from "../src/components/ui/gauge";

/**
 * What a reader who asked for no motion gets.
 *
 * CSS is switched off by one global rule. Framer runs in JS and never sees that rule, so each
 * call site has to ask for itself, and each one is rendered here. `motion-contract.test.ts`
 * holds the scale; this holds the alternative.
 */

jest.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

// Framer asks once per page load and remembers, so the preference has to be set before any render.
beforeAll(() => stubBrowser((query) => query.includes("prefers-reduced-motion")));

const SRC = join(__dirname, "..", "src");
const FILES = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => [f.replaceAll("\\", "/"), readFileSync(join(SRC, f), "utf8").replace(/\/\*[\s\S]*?\*\//g, "")] as const);

/** The nearest ancestor Framer drives; it writes its start state inline. */
const still = (el: HTMLElement | null) => {
  for (let e = el; e; e = e.parentElement) expect(e.style.transform.replace("none", "")).toBe("");
};

describe("every Framer call site, rendered with reduced motion", () => {
  it("is one of the five checked below", () => {
    const sites = FILES.filter(([, src]) => src.includes('from "framer-motion"')).map(([f]) => f);
    expect(sites.sort()).toEqual([
      "app/dashboard/needs-you.tsx",
      "app/entity-conflicts/page.tsx",
      "components/AssistantRail.tsx",
      "components/session-gate.tsx",
      "components/ui/gauge.tsx",
    ]);
  });

  it("gauge: drawn at its value from the first frame", () => {
    const { container } = render(<Gauge value={50} />);
    const ring = container.querySelectorAll("circle")[1];
    expect(Number(ring.getAttribute("stroke-dashoffset"))).toBeCloseTo(Number(ring.getAttribute("stroke-dasharray")) / 2);
  });

  it("needs you: rows do not slide", () => {
    render(<NeedsYou counts={{ decisions: 1, conflicts: 0, meetings: 0, docs: null }} />);
    still(screen.getByText("Approve decisions"));
  });

  it("entity conflicts: cards do not slide", async () => {
    serve();
    render(<EntityConflictsPage />);
    still(await screen.findByText("Raj Patel"));
  });

  it("sign-in: the panel does not slide", async () => {
    serve({ fail: ["/auth/context"] });
    render(<SessionGate>x</SessionGate>);
    still(await screen.findByText("Meridian is unavailable"));
  });

  it("assistant: an answer does not slide", async () => {
    serve();
    render(<AssistantRail />);
    fireEvent.change(screen.getByLabelText("Ask Meridian anything"), { target: { value: "Why?" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    still(await screen.findByText("Why?"));
  });
});

describe("motion that a render cannot show", () => {
  const all = (pattern: RegExp) => FILES.flatMap(([f, src]) => [...src.matchAll(pattern)].map((m) => `${f}: ${m[0]}`));

  it("takes every Framer duration from the tier helper, which returns 0", () => {
    expect(all(/transition=\{(?!transition\("[a-z]+", reduce\)\})[^}]*\}/g)).toEqual([]);
  });

  it("re-lays a list out in one step", () => {
    expect(all(/<motion\.\w+[^>]*?\slayout(?!=\{!reduce\})\b/g)).toEqual([]);
  });

  it("does not glide when scrolling or framing from script", () => {
    // knowledge-graph.tsx glides for 200 ms whatever the reader asked for. Reported on #93;
    // it is in a file another change owns. Delete the exception with the fix.
    const glides = all(/behavior: "smooth"|duration: DURATION\.\w+[^}\n]*/g);
    expect(glides).toEqual(["app/memory/knowledge-graph.tsx: duration: DURATION.state * 1000 "]);
  });

  it("ends every CSS animation and transition at once, loading loops included", () => {
    const css = readFileSync(join(SRC, "app", "globals.css"), "utf8");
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
