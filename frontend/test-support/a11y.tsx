import type { ComponentType } from "react";
import { render, screen } from "@testing-library/react";
import axe from "axe-core";

import { stubBrowser } from "./server";
import { AppShell } from "../src/components/app-shell";
import { SessionGate } from "../src/components/session-gate";
import { TooltipProvider } from "../src/components/vendor/tooltip";

/**
 * What the `a11y*.test.tsx` files share. They are several files only so that jest can run them side by side.
 *
 * axe finds missing names, broken roles and a skipped heading level. It cannot see: jsdom
 * has no layout, so contrast is `palette-contrast.test.ts`'s job, and target size, reflow
 * and what a screen reader actually says are nobody's here.
 */

export async function violations(node: Element | Document = document): Promise<string[]> {
  const { violations: found } = await axe.run(node, {
    runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
    rules: { "color-contrast": { enabled: false } },
  });
  return found
    .flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.html.slice(0, 160)}`));
}

/** Before each test: a browser that can be asked what it does not have. */
export function browser() {
  beforeEach(() => {
    stubBrowser();
    window.localStorage.clear();
  });
  beforeAll(() => {
    let n = 0;
    Object.defineProperty(globalThis, "crypto", { value: { randomUUID: () => `t${n++}` }, configurable: true });
  });
}

/** The page inside the real shell. The caller has already set the address. */
export async function inShell(Page: ComponentType) {
  document.title = "Meridian Board OS";
  document.documentElement.lang = "en";
  render(
    <TooltipProvider>
      <SessionGate>
        <AppShell>
          <Page />
        </AppShell>
      </SessionGate>
    </TooltipProvider>,
  );
  await screen.findByRole("button", { name: "Sign out" });
}
