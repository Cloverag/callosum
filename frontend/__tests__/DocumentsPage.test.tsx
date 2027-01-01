import { act, render, screen, waitFor, fireEvent, within } from "@testing-library/react";
import DocumentsPage from "../src/app/documents/page";
import { documentsApi, type Document, type QuarantineItem } from "../src/lib/documents";
import { ApiError } from "../src/lib/http";

/**
 * The documents surface: intake, the document list, and the quarantine queue.
 *
 * The assertions that matter here are the sensitivity ones. #143 removed a
 * server-side default of `0` — *public* — because omitting the field published a
 * document at the widest visibility in the system. A form that pre-selects a level
 * would reintroduce exactly that one layer up, and it would look like a courtesy
 * while doing it, so it is tested directly rather than left to review.
 */

jest.mock("../src/lib/documents", () => {
  const actual = jest.requireActual("../src/lib/documents");
  return {
    ...actual,
    documentsApi: {
      list: jest.fn(),
      page: jest.fn(),
      get: jest.fn(),
      intake: jest.fn(),
      leftOut: jest.fn(),
      versions: jest.fn(),
      supersede: jest.fn(),
    },
  };
});

const api = documentsApi as jest.Mocked<typeof documentsApi>;

const DOC: Document = {
  id: "11111111-1111-1111-1111-111111111111",
  title: "Q3 Board Transcript",
  doc_type: "transcript",
  source_uri: null,
  sensitivity: 1,
  authored_at: null,
  ingested_at: "2026-08-01T09:00:00Z",
  revision: 1,
  superseded_by_id: null,
  extraction: "done",
};

const QUARANTINED: QuarantineItem = {
  id: "22222222-2222-2222-2222-222222222222",
  workspace_id: "33333333-3333-3333-3333-333333333333",
  document_id: DOC.id,
  chunk_id: null,
  source: "Priya Nair",
  relation: "APPROVED",
  target: "Pricing Model B",
  quote: "We should probably look at the pricing again next quarter.",
  confidence: 0.62,
  reason: "quote_not_found",
  detail: "The quote was not located verbatim in the source chunk.",
  provider: "ollama",
  extractor_model: "qwen2.5:7b",
  created_at: "2026-08-01T09:05:00Z",
};

beforeEach(() => {
  jest.clearAllMocks();
  api.list.mockResolvedValue([DOC]);
  // The list fits on one page, so the page says what the list says.
  api.page.mockImplementation(async () => {
    const items = await api.list();
    return { items, total: items.length, next: null };
  });
  api.leftOut.mockResolvedValue({ items: [], total: 0, next: null });
  api.versions.mockResolvedValue({ revisions: [DOC], withheld: 0, current_id: DOC.id });
});

async function openIntake() {
  render(<DocumentsPage />);
  await waitFor(() => expect(screen.getByText("Q3 Board Transcript")).toBeInTheDocument());
  fireEvent.click(screen.getAllByRole("button", { name: /add a document/i })[0]);
  return screen.getByLabelText(/who may read it/i) as HTMLSelectElement;
}

describe("the sensitivity control", () => {
  it("pre-selects nothing", async () => {
    const select = await openIntake();
    // The empty string is "not chosen" and is deliberately distinct from level 0.
    // A default of 0 here would be the fail-open behaviour #143 removed server-side.
    expect(select.value).toBe("");
    expect(screen.getByRole("option", { name: /choose who may read it/i })).toBeInTheDocument();
  });

  it("will not submit until somebody has chosen", async () => {
    const select = await openIntake();
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: "Comp Review" } });
    fireEvent.change(screen.getByLabelText(/source text/i), { target: { value: "Salary bands." } });

    const submit = screen.getByRole("button", { name: /^add document$/i });
    expect(submit).toBeDisabled();

    fireEvent.change(select, { target: { value: "3" } });
    expect(submit).toBeEnabled();
  });

  it("does not offer level 4, which intake refuses", async () => {
    // `4 restricted` is reserved pending the policy in #143. Offering it would
    // invite a choice the API answers with a 422.
    const select = await openIntake();
    const options = within(select).getAllByRole("option").map((o) => o.textContent ?? "");
    expect(options.some((t) => /Restricted/.test(t))).toBe(false);
    expect(options.filter((t) => t.includes(":"))).toHaveLength(4);
  });
});

describe("when the server refuses the filing", () => {
  it("shows the refusal verbatim and does not retry at a lower level", async () => {
    // The 403 detail names the level this caller may actually use. Paraphrasing it
    // to "permission denied" would discard the only actionable part.
    api.intake.mockRejectedValue(
      new ApiError(403, "forbidden", "Sensitivity 3 is above your clearance (1). You may file at level 1 or below."),
    );

    const select = await openIntake();
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: "Comp Review" } });
    fireEvent.change(screen.getByLabelText(/source text/i), { target: { value: "Salary bands." } });
    fireEvent.change(select, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: /^add document$/i }));

    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/above your clearance \(1\)/));
    // Exactly one attempt: a silent re-file at a lower level would tell the user
    // their document is protected at a level it is not.
    expect(api.intake).toHaveBeenCalledTimes(1);
    expect(api.intake.mock.calls[0][0].sensitivity).toBe(3);
  });

  it("reports a duplicate as recognition, not as an error", async () => {
    api.intake.mockRejectedValue(
      new ApiError(409, "duplicate_document", "Document with content hash 'abc' already exists in this workspace"),
    );

    const select = await openIntake();
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: "Same Memo" } });
    fireEvent.change(screen.getByLabelText(/source text/i), { target: { value: "Identical body." } });
    fireEvent.change(select, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /^add document$/i }));

    expect((await screen.findByText(/matches an existing document/i)).closest("[role=status]")).not.toBeNull();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says what happened when a refusal is not a duplicate", async () => {
    api.intake.mockRejectedValue(new ApiError(409, "conflict", "It was superseded by someone else."));
    const select = await openIntake();
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: "Memo" } });
    fireEvent.change(screen.getByLabelText(/source text/i), { target: { value: "Body." } });
    fireEvent.change(select, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /^add document$/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent("It was superseded by someone else.");
    expect(document.body.textContent).not.toMatch(/matches an existing document/i);
  });

  it("discloses nothing about the document it matched", async () => {
    /**
     * The assertion that binds (#147).
     *
     * The dialog used to render `api.message` verbatim, so whatever the API put in a
     * 409 reached the screen. That was safe only because the message happened to
     * contain nothing — it is not a property anything enforced, and a server-side
     * change would have leaked through silently.
     *
     * Here the 409 carries a title, an author and a sensitivity. None may appear.
     * A low-clearance member submitting leaked content must not learn what the board
     * calls a confidential document merely because dedup fired.
     */
    api.intake.mockRejectedValue(
      new ApiError(
        409,
        "duplicate_document",
        "Duplicate of 'Project Halberd — Termination Terms' filed by r.malhotra at sensitivity 3",
      ),
    );

    const select = await openIntake();
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: "Leaked Memo" } });
    fireEvent.change(screen.getByLabelText(/source text/i), { target: { value: "Body." } });
    fireEvent.change(select, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /^add document$/i }));

    const status = (await screen.findByText(/matches an existing document/i)).closest("[role=status]")!;
    expect(status).toHaveTextContent(/matches an existing document/i);

    for (const leak of ["Halberd", "Termination", "r.malhotra", "sensitivity 3"]) {
      expect(document.body.textContent).not.toContain(leak);
    }
  });
});

describe("the quarantine queue", () => {
  it("renders the refused quote and its provenance, not a count", async () => {
    // A count would summarise the one thing this product refuses to summarise.
    api.leftOut.mockResolvedValue({ items: [{ ...QUARANTINED, document_title: "Q3 Board Transcript" }], total: 1, next: null });
    render(<DocumentsPage />);

    fireEvent.click(await screen.findByRole("tab", { name: /left out/i }));

    expect(await screen.findByText(/We should probably look at the pricing again next quarter/)).toBeInTheDocument();
    expect(screen.getByText("Quote not found in the source")).toBeInTheDocument();
    expect(screen.getByText(/qwen2\.5:7b/)).toBeInTheDocument();
  });

  it("says an empty queue is a result, not an absence of checking", async () => {
    render(<DocumentsPage />);
    fireEvent.click(await screen.findByRole("tab", { name: /left out/i }));
    expect(await screen.findByText("Nothing was left out")).toBeInTheDocument();
  });
});

describe("the document list", () => {
  it("offers the action that ends the empty state", async () => {
    api.list.mockResolvedValue([]);
    render(<DocumentsPage />);
    await waitFor(() => expect(screen.getByText("No documents yet")).toBeInTheDocument());
    expect(screen.getAllByRole("button", { name: /add a document/i }).length).toBeGreaterThan(1);
  });

  it("states a failed load once rather than rendering an empty workspace", async () => {
    api.list.mockRejectedValue(new ApiError(500, "internal", "Server error."));
    render(<DocumentsPage />);
    expect(await screen.findByText(/could not be loaded/i)).toBeInTheDocument();
  });

  it("shows a newly ingested document without a refetch", async () => {
    const created: Document = { ...DOC, id: "44444444-4444-4444-4444-444444444444", title: "Freshly Ingested" };
    api.intake.mockResolvedValue(created);

    const select = await openIntake();
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: "Freshly Ingested" } });
    fireEvent.change(screen.getByLabelText(/source text/i), { target: { value: "Body." } });
    fireEvent.change(select, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: /^add document$/i }));

    await waitFor(() => expect(screen.getByText("Freshly Ingested")).toBeInTheDocument());
    expect(api.list).toHaveBeenCalledTimes(1);
  });
});

/**
 * Document versions (P4, ADR-017).
 *
 * The withholding assertions are the ones that matter. A revision may sit ABOVE its
 * predecessor's sensitivity, so a chain a reader can enter may continue past their
 * clearance — and what they are told then is a count, never a title, a date or an id.
 */
describe("the version chain", () => {
  async function openHistory() {
    render(<DocumentsPage />);
    await waitFor(() => expect(screen.getByText("Q3 Board Transcript")).toBeInTheDocument());
    // `act`, because expanding the row mounts `VersionChain`, whose effect resolves a
    // promise in a microtask that `fireEvent`'s own act() wrapper has already left. The
    // assertions pass either way — this is here so the suite's output stays readable,
    // and an act warning that is always present is one nobody reads when it matters.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /history/i }));
    });
  }

  it("discloses a withheld revision as a count and nothing else", async () => {
    api.versions.mockResolvedValue({
      revisions: [DOC],
      withheld: 2,
      current_id: null,
    });

    await openHistory();

    await waitFor(() => expect(screen.getByText(/2 withheld/i)).toBeInTheDocument());
    expect(screen.getByText(/2 withheld/i)).toHaveTextContent(/above your clearance/i);
  });

  it("says the current revision is unknown rather than promoting a superseded one", async () => {
    // The failure this guards: marking the newest READABLE revision as current would
    // badge a document the board has already corrected as the one in force, and the
    // reader would have no signal at all. Worse news, true statement.
    api.versions.mockResolvedValue({ revisions: [DOC], withheld: 1, current_id: null });

    await openHistory();

    await waitFor(() =>
      expect(screen.getByText(/current version is not visible to you/i)).toBeInTheDocument(),
    );
    expect(screen.queryByText(/^Current$/)).not.toBeInTheDocument();
  });

  it("marks the current revision when it is visible", async () => {
    const v2: Document = { ...DOC, id: "55555555-5555-5555-5555-555555555555", title: "Q3 Board Transcript (corrected)", revision: 2 };
    api.versions.mockResolvedValue({ revisions: [DOC, v2], withheld: 0, current_id: v2.id });

    await openHistory();

    await waitFor(() => expect(screen.getByText("Q3 Board Transcript (corrected)")).toBeInTheDocument());
    expect(screen.getByText("Current")).toBeInTheDocument();
    expect(screen.getByText("Version 1")).toBeInTheDocument();
    expect(screen.getByText("Version 2")).toBeInTheDocument();
  });

  it("calls a chain of one the ordinary case, not an empty state", async () => {
    await openHistory();
    await waitFor(() => expect(screen.getByText(/only version/i)).toBeInTheDocument());
  });

  it("marks a superseded row without hiding it", async () => {
    api.list.mockResolvedValue([{ ...DOC, superseded_by_id: "99999999-9999-9999-9999-999999999999" }]);

    render(<DocumentsPage />);

    await waitFor(() => expect(screen.getByText("Superseded")).toBeInTheDocument());
    // Still readable. It is still the record; it is simply no longer in force.
    expect(screen.getByText("Q3 Board Transcript")).toBeInTheDocument();
  });
});

describe("filing a revision", () => {
  async function openRevision() {
    render(<DocumentsPage />);
    await waitFor(() => expect(screen.getByText("Q3 Board Transcript")).toBeInTheDocument());
    fireEvent.click(screen.getByRole("button", { name: /^New version/ }));
    return screen.getByLabelText(/who may read it/i) as HTMLSelectElement;
  }

  it("does not offer a classification below the document being revised", async () => {
    // DOC is sensitivity 1. Level 0 would be a downgrade, which the server refuses —
    // offering it would invite a 403 the user cannot act on. The filter is a
    // convenience; the refusal is the rule.
    const select = await openRevision();
    const values = Array.from(select.options).map((o) => o.value);
    expect(values).toEqual(["", "1", "2", "3"]);
  });

  it("still pre-selects nothing, including the predecessor's own level", async () => {
    // Carrying the level over would look helpful and would quietly re-file at a
    // classification nobody re-considered.
    const select = await openRevision();
    expect(select.value).toBe("");
  });

  it("posts to supersede rather than intake, and links the predecessor in place", async () => {
    const v2: Document = { ...DOC, id: "66666666-6666-6666-6666-666666666666", title: "Corrected", revision: 2 };
    api.supersede.mockResolvedValue(v2);

    const select = await openRevision();
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: "Corrected" } });
    fireEvent.change(screen.getByLabelText(/source text/i), { target: { value: "Fixed body." } });
    fireEvent.change(select, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /add version/i }));

    await waitFor(() => expect(api.supersede).toHaveBeenCalledWith(DOC.id, expect.objectContaining({ title: "Corrected" })));
    expect(api.intake).not.toHaveBeenCalled();
    // The predecessor's badge appears without a refetch — the id is not invented, this
    // caller just filed the revision and is cleared for it.
    await waitFor(() => expect(screen.getByText("Superseded")).toBeInTheDocument());
    expect(api.list).toHaveBeenCalledTimes(1);
  });

  it("surfaces a refused downgrade verbatim", async () => {
    api.supersede.mockRejectedValue(
      new ApiError(403, "forbidden", "Sensitivity 0 is below the document being revised (1)."),
    );

    const select = await openRevision();
    fireEvent.change(screen.getByLabelText(/^title$/i), { target: { value: "Corrected" } });
    fireEvent.change(screen.getByLabelText(/source text/i), { target: { value: "Fixed body." } });
    fireEvent.change(select, { target: { value: "1" } });
    fireEvent.click(screen.getByRole("button", { name: /add version/i }));

    await waitFor(() => expect(screen.getByText(/below the document being revised/i)).toBeInTheDocument());
  });
});
