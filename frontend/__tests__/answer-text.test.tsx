import { render } from "@testing-library/react";
import { AnswerText, plainMarks, plainText } from "@/components/assistant/answer-text";
import { citationsOf, type AssistantAnswer } from "@/lib/assistant";

const REPLY = "**What was decided?**  \nThe board **rejected** it.\n\n1. **Margin** fell.【1†L9-L13】  \n\n2. Runway【2†L1】【2†L4】\n   was short.\n\n- Ana <img src=x onerror=alert(1)>";

it("draws the marks a model writes, and nothing in a reply becomes HTML", () => {
  const { container } = render(<AnswerText text={REPLY} sources={8} />);
  expect(container.textContent).not.toMatch(/\*\*|【|†/);
  expect([...container.querySelectorAll("h3, p, ol > li, ul > li")].map((e) => e.textContent)).toEqual([
    "What was decided?", "The board rejected it.", "Margin fell. [1]", "Runway [2] was short.", "Ana <img src=x onerror=alert(1)>",
  ]);
  expect(container.querySelector("img")).toBeNull();
  expect(plainText(REPLY, 8)).toMatch(/^What was decided\?\nThe board rejected it\./);
});

it("writes sources one way, and drops a number that names none", () => {
  expect(plainMarks("A [Source 2†L1-L9]. B [Source 11, Source 1]. C [Source 15]. D [2026 budget] E [3][3].", 8)).toBe("A [2]. B [1]. C. D [2026 budget] E [3].");
});

it("cites the facts that bear on the question, as sentences", () => {
  const graph_facts = ['Raj —ATTENDED→ Offsite  (evidence: "Raj was at the offsite")', 'Marcus —OPPOSED→ Reject Pricing Model B  (evidence: "I push back")', 'Pricing —ALIAS_OF→ Pricing Model B  (evidence: "Model B")'];
  expect(citationsOf({ graph_facts } as AssistantAnswer, "Who was against Pricing Model B?")).toEqual([{ statement: "Marcus opposed rejecting Pricing Model B.", quote: "I push back" }]);
});

it("slants words between single stars, and leaves other stars alone", () => {
  const { container } = render(<AnswerText text={"*Why*: cash. 2 * 3 * 4 and **bold *in* it**, a*b*c"} sources={0} />);
  expect([...container.querySelectorAll("em")].map((e) => e.textContent)).toEqual(["Why"]);
  expect(container).toHaveTextContent("Why: cash. 2 * 3 * 4 and bold *in* it, a*b*c");
  expect(plainText("*Why*: 2 * 3 * 4", 0)).toBe("Why: 2 * 3 * 4");
});
