import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import MemoryPage from "../src/app/memory/page";
import { hierarchyLayout } from "../src/app/memory/hierarchy-layout";
import { toGraphView } from "../src/lib/graph";
import { ApiError, apiGet } from "../src/lib/http";
import { response } from "../test-support/graph-response";

jest.mock("../src/lib/http", () => ({ ...jest.requireActual("../src/lib/http"), apiGet: jest.fn() }));
// Both ship as ESM only, which jest cannot load here. The stand-in draws each node with the
// page's own node component, so an unknown type still goes through real rendering code.
jest.mock("@xyflow/react", () => {
  const { useState } = jest.requireActual("react");
  return {
    ReactFlow: ({ nodes, nodeTypes }: { nodes: { id: string; type: string }[]; nodeTypes: Record<string, React.FC<{ id: string; type: string }>> }) =>
      nodes.map((n) => {
        const Node = nodeTypes[n.type];
        return <div key={n.id} data-id={n.id} className="react-flow__node"><Node {...n} /></div>;
      }),
    useNodesState: (initial: unknown[]) => [...useState(initial), () => {}],
    Background: () => null,
    Controls: () => null,
    Handle: () => null,
    Panel: () => null,
    MarkerType: {},
    Position: {},
  };
});
jest.mock("../src/app/memory/force-layout", () => {
  const layout = { tick: 0, positionOf: () => ({ x: 0, y: 0 }) };
  return { useForceLayout: () => layout };
});
const get = apiGet as jest.Mock;
// The map is offered where there is room for it.
const matchMedia = window.matchMedia;
const roomy = () => { window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia; };
afterEach(() => { window.matchMedia = matchMedia; });

beforeEach(() => get.mockReset());

describe("/memory reads the live graph", () => {
  it("says it is loading, then shows what the server sent with its source and quote", async () => {
    let send: (r: unknown) => void = () => {};
    get.mockReturnValue(new Promise((resolve) => (send = resolve)));
    render(<MemoryPage />);
    expect(screen.getByText("Loading the memory…")).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/graph");

    await act(async () => send(response()));
    const list = screen.getAllByRole("list", { name: /^From /, hidden: true })[0];
    expect(within(list).getByText("Ana signed the lease.")).toHaveClass("mark-found");
    // Names, never the ids the API uses to join rows.
    expect(within(list).getByText("Ana approved “Sign the lease”.")).toBeInTheDocument();
    expect(list).not.toHaveTextContent("Person:Ana");
    expect(screen.queryByText(/withheld/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sample data/)).not.toBeInTheDocument();
  });

  it("finds a misspelt word in the list, and says that it is a guess", async () => {
    get.mockResolvedValue(response());
    render(<MemoryPage />);
    const field = await screen.findByRole("searchbox");
    const facts = () => screen.queryAllByText(/^(Ana signed the lease\.|It frobnicated\.)$/).map((e) => e.textContent);
    fireEvent.change(field, { target: { value: "frobnicated" } });
    expect(facts()).toEqual(["It frobnicated."]);
    expect(screen.queryByText(/closest/)).not.toBeInTheDocument();
    fireEvent.change(field, { target: { value: "frobincated" } });
    expect(facts()).toEqual(["It frobnicated."]);
    expect(screen.getByRole("status")).toHaveTextContent("Nothing says “frobincated”. This fact is the closest to it.");
    fireEvent.change(field, { target: { value: "xylophone" } });
    expect(facts()).toEqual([]);
    expect(screen.getByRole("status")).toHaveTextContent("No approved fact says “xylophone”.");
    fireEvent.change(field, { target: { value: "?!" } });
    expect(facts()).toEqual([]);
  });

  it("reports a failed load instead of an empty graph", async () => {
    get.mockRejectedValue(new ApiError(503, "service_unavailable", "Not available right now."));
    render(<MemoryPage />);
    expect(await screen.findByText("Memory could not be loaded.")).toBeInTheDocument();
    expect(screen.queryByText(/No approved facts/)).not.toBeInTheDocument();
  });

  it("tells an empty graph from one the reader may not see", async () => {
    const none = { documents: [], entities: [], relationships: [], total_entities: 0, total_relationships: 0 };
    get.mockResolvedValue(response(none));
    const { unmount } = render(<MemoryPage />);
    expect(await screen.findByText("No approved facts yet.")).toBeInTheDocument();
    unmount();

    get.mockResolvedValue(response({ ...none, withheld_entities: 1, withheld_relationships: 2 }));
    render(<MemoryPage />);
    expect(await screen.findByText("Nothing here is readable at your clearance.")).toBeInTheDocument();
    expect(screen.getByText("1 name and 2 connections withheld")).toBeInTheDocument();
  });

  it("prints the server's withheld counts and says when the graph was cut", async () => {
    get.mockResolvedValue(
      response({ withheld_entities: 7, withheld_relationships: 1, truncated: true, total_entities: 512, total_relationships: 40 })
    );
    render(<MemoryPage />);
    expect(await screen.findByText("7 names and 1 connection withheld")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 3 of 512 names");
    expect(screen.getByRole("status")).toHaveTextContent("2 of 40 connections");
  });

  it("shows an unknown entity or relation type by its own name", async () => {
    roomy();
    get.mockResolvedValue(response());
    render(<MemoryPage />);
    expect(await screen.findByRole("option", { name: "Widget (1)" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Map" }));
    expect(await screen.findByText("Widget", { selector: ".shadow-card > div" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "frobnicated (1)" })).toBeInTheDocument();
  });

  it("narrows by document id, and opens a decision by its node id", async () => {
    roomy();
    get.mockResolvedValue(response());
    render(<MemoryPage />);
    // Two documents share the title "Lease memo", so only the id tells them apart.
    const show = await screen.findByLabelText("Show");
    fireEvent.change(show, { target: { value: "document:d2" } });
    expect(show).toHaveValue("document:d2");

    fireEvent.click(screen.getByRole("button", { name: "Sign the lease" }));
    expect(screen.getByRole("heading", { level: 3, name: "Sign the lease" })).toBeInTheDocument();
    expect(show).toHaveValue(""); // one question at a time
    const words = screen.getByRole("region", { name: "The words behind it" });
    await waitFor(() => expect(words).toHaveFocus()); // it is further up the page than the button
    expect(within(words).getByText("It frobnicated.")).toBeInTheDocument();
  });

  it("opens a name's words from the keyboard, which React Flow does not report", async () => {
    roomy();
    get.mockResolvedValue(response());
    render(<MemoryPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Map" }));
    const node = await screen.findByText("Widget", { selector: ".shadow-card > div" });
    const wrapper = node.closest<HTMLElement>(".react-flow__node")!;
    fireEvent.keyDown(wrapper, { key: "Enter" });
    expect(screen.getByRole("heading", { level: 3, name: "Ana" })).toBeInTheDocument();
    fireEvent.keyDown(wrapper, { key: "Escape" });
    expect(screen.queryByRole("heading", { level: 3 })).not.toBeInTheDocument();
  });

  it("counts what waits and what was left out only when somebody opens the checks", async () => {
    get.mockImplementation(async (path: string) =>
      path === "/facts" ? { facts: [], total: 12, withheld: 0 } : path === "/documents/quarantine/page" ? { items: [], total: 3, next: null } : response());
    render(<MemoryPage />);
    const checks = (await screen.findByText("How well the memory is checked")).closest("details")!;
    expect(get.mock.calls.map(([path]) => path)).toEqual(["/graph"]);

    checks.open = true;
    fireEvent(checks, new Event("toggle"));
    const row = (label: string) => screen.getByText(label).nextElementSibling;
    await waitFor(() => expect(row("Facts waiting for approval")).toHaveTextContent("12"));
    expect(row("Left out for lack of proof")).toHaveTextContent("3");
  });

  it("says a count that could not be read was not counted, never zero", async () => {
    get.mockImplementation(async (path: string) => {
      if (path !== "/graph") throw new ApiError(500, "internal", "No.");
      return response();
    });
    render(<MemoryPage />);
    const checks = (await screen.findByText("How well the memory is checked")).closest("details")!;
    checks.open = true;
    fireEvent(checks, new Event("toggle"));
    await act(async () => {});
    expect(screen.getByText("Facts waiting for approval").nextElementSibling).toHaveTextContent("—");
  });
});

describe("the layouts place nodes that carry no coordinates", () => {
  it("gives every node its own finite position, with self-loops, repeats and a missing end", () => {
    const view = toGraphView(response());
    const [edge] = view.edges;
    const at = hierarchyLayout(view.nodes, [
      ...view.edges,
      { ...edge, id: "again" },
      { ...edge, id: "loop", target: edge.source },
      { ...edge, id: "dangling", target: "Person:Nobody" },
    ]);
    const points = view.nodes.map((n) => at.get(n.id)!);
    expect(points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true);
    expect(new Set(points.map((p) => `${p.x},${p.y}`)).size).toBe(view.nodes.length);
    expect(at.size).toBe(view.nodes.length);
  });
});
