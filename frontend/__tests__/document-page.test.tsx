import { fireEvent, render, screen, within } from "@testing-library/react";
import DocumentPage from "../src/app/documents/[id]/page";
import { findWords, paragraphs } from "../src/lib/source-text";
import { LinesAround } from "../src/components/source-text";
import { serve } from "../test-support/server";

let id = "d1";
jest.mock("next/navigation", () => ({ useParams: () => ({ id }) }));

/** A source shows the words that are on record, and where they stand in the rest of it. */
describe("one document", () => {
  it("marks every passage on record where it stands in the text", async () => {
    id = "d1";
    serve();
    render(<DocumentPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Board deck" })).toBeInTheDocument();
    const words = document.getElementById("r0")!;
    expect(words).toHaveClass("mark-found");
    expect(words).toHaveTextContent(/^Let us adopt it\.$/);
    expect(words.closest("p")).toHaveTextContent("PAT: Let us adopt it. We start in March.");
    expect(screen.getByRole("link", { name: /See it in the text/ })).toHaveAttribute("href", "#r0");
  });

  it("does not mark a passage that the document does not hold", async () => {
    id = "d1";
    const server = serve();
    global.fetch = (async (at: string) => (String(at).endsWith("/d1/text") ? { ok: true, status: 200, json: async () => ({ text: "Something else." }) } : server(at))) as unknown as typeof fetch;
    render(<DocumentPage />);
    expect(await screen.findByText("Approved, but not found in the text")).toBeInTheDocument();
    expect(document.querySelector(".mark-found")).toBeNull();
  });

  it("keeps the passages, and says so, when the text does not load", async () => {
    id = "d1";
    serve({ fail: ["/api/documents/d1/text"] });
    render(<DocumentPage />);
    expect(await screen.findByText(/Its text could not be loaded/)).toBeInTheDocument();
    expect(within(document.getElementById("r0")!).getByText("Let us adopt it.")).toHaveClass("mark-found");
  });

  it("does not say whether a document it cannot show exists", async () => {
    id = "gone";
    serve();
    render(<DocumentPage />);
    expect(await screen.findByRole("heading", { name: "Document not found" })).toBeInTheDocument();
    expect(screen.getByText(/or the document is above your clearance/)).toBeInTheDocument();
  });

  it("does not call unread passages none", async () => {
    id = "d1";
    serve({ fail: ["/api/graph"] });
    render(<DocumentPage />);
    expect(await screen.findByText(/They could not be loaded/)).toBeInTheDocument();
    expect(screen.queryByText(/No approved fact comes from this document/)).toBeNull();
  });
});

it("shows the lines round some words, and nothing further away", async () => {
  serve();
  render(<LinesAround documentId="d1" words="Pat takes Plan B." />);
  expect(screen.queryByText(/Is it cheaper/)).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Read the lines round it" }));
  expect(await screen.findByText(/Is it cheaper/)).toBeInTheDocument();
  expect(document.querySelector("mark")).toHaveTextContent("Pat takes Plan B.");
  expect(screen.queryByText(/We start in March/)).toBeNull();
});

/** The highlighter says "found, letter for letter", so this must be as strict as the engine. */
it.each([
  ["a line break and a curly mark", "It’s our\nplan.", "it's our plan.", [0, 14]],
  ["nothing across a blank line", "It is our\n\nplan.", "our plan", null],
  ["no other words", "It is our plan.", "it is the plan", null],
  ["the whole name before a part of one", "Banana, then Ana.", "Ana", [13, 16]],
  ["signs as signs", "Is it (a+b)?", "(a+b)?", [6, 12]],
])("finds %s", (_, text, words, at) => {
  expect(findWords(text, words)).toEqual(at);
});

it("cuts a text at its blank lines and loses no words", () => {
  const text = "\n\nA\nb \n \n\nC\r\n\r\nD\n";
  const cut = paragraphs(text);
  expect(cut.map((p) => p.text)).toEqual(["A\nb", "C", "D"]);
  expect(cut.every((p) => text.startsWith(p.text, p.start))).toBe(true);
});
