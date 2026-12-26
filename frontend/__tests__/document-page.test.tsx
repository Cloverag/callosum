import { render, screen, within } from "@testing-library/react";
import DocumentPage from "../src/app/documents/[id]/page";
import { serve } from "../test-support/server";

let id = "d1";
jest.mock("next/navigation", () => ({ useParams: () => ({ id }) }));

/** A source opens at the words that are on record. Its whole text never reaches a browser, and the page says so. */
describe("one document", () => {
  it("shows every passage on record, and says the rest is not shown", async () => {
    id = "d1";
    serve();
    render(<DocumentPage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Board deck" })).toBeInTheDocument();
    const passage = document.getElementById("r0")!;
    expect(within(passage).getByText("Let us adopt it.")).toHaveClass("mark-found");
    expect(screen.getByText(/The rest of the document is not shown/)).toBeInTheDocument();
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
