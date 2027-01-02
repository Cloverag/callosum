import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { AssistantRail } from "../src/components/AssistantRail";
import { ApiError } from "../src/lib/http";
import { stubBrowser } from "../test-support/server";

const mockPost = jest.fn();
jest.mock("../src/lib/http", () => ({
  ...jest.requireActual("../src/lib/http"),
  apiGet: jest.fn().mockResolvedValue([]),
  // A server that answers in one piece: one line, the answer. Or line by line, as promises.
  apiPostLines: async function* (path: string, body: unknown) {
    const got = await mockPost(path, body);
    for (const line of Array.isArray(got) ? got : [got]) yield await line;
  },
}));
let context = { principal_id: "p1", workspace_id: "w1", name: "Ana Ito" };
jest.mock("../src/components/session-gate", () => ({ useSession: () => ({ context }), useCanEdit: () => true, useMayReport: () => () => true }));
jest.mock("next/navigation", () => ({ useRouter: () => ({ push: jest.fn() }) }));

const post = mockPost;
const answer = (over: object = {}) => ({
  text: "Ana approved it [1].",
  abstained: false,
  withheld: 0,
  graph_facts: [],
  evidence: [{ document_title: "Lease", replaced: false }],
  ...over,
});

beforeAll(() => {
  let n = 0;
  Object.defineProperty(globalThis, "crypto", { value: { randomUUID: () => `t${n++}` }, configurable: true });
  Element.prototype.scrollTo = jest.fn() as never;
});
beforeEach(() => {
  post.mockReset();
  context = { principal_id: "p1", workspace_id: "w1", name: "Ana Ito" };
});

async function ask(question = "Who approved the lease?") {
  fireEvent.change(screen.getByLabelText("Ask Meridian anything"), { target: { value: question } });
  await act(async () => fireEvent.keyDown(screen.getByLabelText("Ask Meridian anything"), { key: "Enter" }));
}

describe("the assistant rail asks the live engine", () => {
  it("shows it is waiting, and takes no second question meanwhile", async () => {
    post.mockReturnValue(new Promise(() => {}));
    render(<AssistantRail open />);
    await ask();
    expect(post).toHaveBeenCalledWith("/ask", { question: "Who approved the lease?" });
    expect(screen.getByText(/Working out what to look for/)).toBeInTheDocument();
    await ask("Another?");
    expect(post).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Sample data/)).not.toBeInTheDocument();
  });

  it("cites the returned facts, and numbers each source as the answer does", async () => {
    post.mockResolvedValue(
      answer({
        text: "Ana did [1][3], and the minutes agree [2].",
        withheld: 1,
        graph_facts: [
          'Ana —APPROVED→ Lease  (evidence: "I said "yes" to it")',
          "path: Ana —APPROVED→ Lease ←ABOUT— Memo",
        ],
        evidence: ["Lease memo", "Minutes", "Lease memo"].map((document_title) => ({ document_id: document_title === "Minutes" ? "d2" : "d1", document_title, replaced: document_title === "Minutes" })),
      })
    );
    render(<AssistantRail open />);
    await ask();
    expect(screen.getByText("Ana approved “Lease”.")).toBeInTheDocument();
    expect(screen.getByText(/I said "yes" to it/)).toBeInTheDocument();
    expect(screen.queryByText(/path:/)).not.toBeInTheDocument();
    const source = (title: string) => screen.getByRole("link", { name: title });
    expect(source("Lease memo")).toHaveAttribute("href", "/documents/d1");
    expect(source("Lease memo").closest("li")).toHaveTextContent(/^\[1\]\[3\] Lease memo$/);
    expect(source("Minutes").closest("li")).toHaveTextContent("[2] Minutes (replaced by a newer version)");
    expect(screen.queryByText(/rests on a document that a newer version/)).not.toBeInTheDocument();
    expect(screen.getByText(/1 source withheld/)).toBeInTheDocument();
  });

  it("warns when all it cites was replaced, and shows the record when it cites nothing", async () => {
    post.mockResolvedValue(answer({ text: "It was 300 000 [1].", evidence: [{ document_id: "d1", document_title: "Old notes", replaced: true }] }));
    const { unmount } = render(<AssistantRail open />);
    await ask();
    expect(screen.getByText(/rests on a document that a newer version has replaced/)).toBeInTheDocument();
    unmount();
    post.mockResolvedValue(answer({ text: "The provided documents do not contain any information about it.", evidence: [{ document_id: "d3", document_title: "Confidential plan", replaced: false }] }));
    render(<AssistantRail open />);
    await ask();
    expect(screen.queryByText("Confidential plan")).not.toBeInTheDocument();
  });

  it("reads the record once for a question, however the answer arrives", async () => {
    const read = jest.requireMock("../src/lib/http").apiGet as jest.Mock;
    read.mockClear();
    let finish: (reply: object) => void = () => {};
    post.mockResolvedValue([{ type: "text", text: "The documents " }, new Promise((done) => { finish = done; })]);
    render(<AssistantRail open />);
    await ask();
    expect(screen.getByText(/The documents/)).toBeInTheDocument();
    await act(async () => finish(answer({ text: "The documents do not say.", evidence: [] })));
    expect(screen.getByText("The documents do not say.")).toBeInTheDocument();
    expect(read.mock.calls.filter(([path]) => path === "/documents")).toHaveLength(1);
  });

  it("renders the reply as text, never as markup", async () => {
    post.mockResolvedValue(answer({ text: '<img src=x onerror="alert(1)"><b>hi</b>' }));
    const { container } = render(<AssistantRail open />);
    await ask();
    expect(screen.getByText('<img src=x onerror="alert(1)"><b>hi</b>')).toBeInTheDocument();
    expect(container.querySelector("img, b")).toBeNull();
  });

  it("does not claim that nothing was withheld when nobody could count", async () => {
    post.mockResolvedValue(answer({ withheld: null }));
    render(<AssistantRail open />);
    await ask("Who opposed Model B?");
    expect(await screen.findByText(/Part of the search did not work/)).toBeInTheDocument();
    expect(screen.queryByText(/withheld/)).not.toBeInTheDocument();
  });

  it("shows an abstention as one, with its withheld count", async () => {
    post.mockResolvedValue(answer({ text: "Nothing you can read answers that.", abstained: true, withheld: 3 }));
    render(<AssistantRail open />);
    await ask();
    expect(screen.getByText("Nothing you can read answers that.").closest(".text-muted-foreground")).not.toBeNull();
    expect(screen.getByText(/3 sources withheld/)).toBeInTheDocument();
    expect(screen.queryByText("Verified")).not.toBeInTheDocument();
  });

  it.each([
    [new ApiError(503, "service_unavailable", "Answers are not available right now."), "I cannot write an answer right now"],
    [new ApiError(429, "rate_limited", "Too many requests."), "Too many questions in a short time. Wait a minute, then ask again."],
    [new TypeError("fetch failed"), "I cannot write an answer right now"],
    [new ApiError(500, "http_error", "Internal Server Error"), "I cannot write an answer right now"],
  ])("explains a failure and lets the reader ask again", async (failure, message) => {
    post.mockRejectedValueOnce(failure).mockResolvedValueOnce(answer());
    render(<AssistantRail open />);
    await ask();
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    await ask("Again?");
    expect(screen.getByText("Ana approved it [1].")).toBeInTheDocument();
  });

  it.each([
    ["person", { principal_id: "p2", workspace_id: "w1", name: "Bo" }],
    ["workspace", { principal_id: "p1", workspace_id: "w2", name: "Ana Ito" }],
  ])("drops the conversation and any late answer when the %s changes", async (_, next) => {
    let send: (a: unknown) => void = () => {};
    post.mockReturnValue(new Promise((resolve) => (send = resolve)));
    const { rerender } = render(<AssistantRail open />);
    await ask();
    context = next;
    rerender(<AssistantRail open />);
    await act(async () => send(answer()));
    expect(screen.queryByText("Who approved the lease?")).not.toBeInTheDocument();
    expect(screen.queryByText("Ana approved it [1].")).not.toBeInTheDocument();
  });
});

it("is a column on a wide screen, which takes the keyboard and gives it back", () => {
  stubBrowser((query) => query === "(min-width: 1280px)");
  const button = (open: boolean) => <><button>Ask</button><AssistantRail open={open} /></>;
  const { rerender } = render(button(false));
  screen.getByRole("button", { name: "Ask" }).focus();
  rerender(button(true));
  expect(screen.getByRole("complementary", { name: "Ask Meridian" })).toBeInTheDocument();
  expect(screen.getByLabelText("Ask Meridian anything")).toHaveFocus();
  rerender(button(false));
  expect(screen.getByRole("button", { name: "Ask" })).toHaveFocus();
  stubBrowser();
});

it("opens as a drawer on a small screen, and keeps the conversation when it closes", async () => {
  post.mockResolvedValue(answer());
  const onOpenChange = jest.fn();
  const { rerender } = render(<AssistantRail open onOpenChange={onOpenChange} />);
  const drawer = within(await screen.findByRole("dialog", { name: "Ask Meridian" }));
  fireEvent.change(drawer.getByLabelText("Ask Meridian anything"), { target: { value: "Who approved it?" } });
  await act(async () => fireEvent.click(drawer.getByRole("button", { name: "Send" })));
  expect(drawer.getByText("Ana approved it [1].")).toBeInTheDocument();
  fireEvent.click(drawer.getByRole("button", { name: "Close" }));
  expect(onOpenChange).toHaveBeenCalledWith(false);

  rerender(<AssistantRail open={false} onOpenChange={onOpenChange} />);
  rerender(<AssistantRail open onOpenChange={onOpenChange} />);
  const again = within(await screen.findByRole("dialog", { name: "Ask Meridian" }));
  expect(again.getByText("Who approved it?")).toBeInTheDocument();
});
