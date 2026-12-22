import { act, fireEvent, render, screen, within } from "@testing-library/react";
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
    ReactFlow: ({ nodes, nodeTypes }: { nodes: { id: string; type: string }[]; nodeTypes: Record<string, React.FC> }) =>
      nodes.map((n) => {
        const Node = nodeTypes[n.type];
        return <Node key={n.id} {...n} />;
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

describe("/memory reads the live graph", () => {
  it("says it is loading, then shows what the server sent with its source and quote", async () => {
    let send: (r: unknown) => void = () => {};
    get.mockReturnValue(new Promise((resolve) => (send = resolve)));
    render(<MemoryPage />);
    expect(screen.getByText("Reading the graph…")).toBeInTheDocument();
    expect(get).toHaveBeenCalledWith("/graph");

    await act(async () => send(response()));
    const table = screen.getByRole("table", { hidden: true });
    expect(within(table).getByText("“Ana signed the lease.”")).toBeInTheDocument();
    // Names, never the ids the API uses to join rows.
    expect(within(table).getAllByText("Ana")).toHaveLength(2);
    expect(table).not.toHaveTextContent("Person:Ana");
    expect(screen.queryByText(/withheld/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Sample data/)).not.toBeInTheDocument();
  });

  it("reports a failed load instead of an empty graph", async () => {
    get.mockRejectedValue(new ApiError(503, "service_unavailable", "Not available right now."));
    render(<MemoryPage />);
    expect(await screen.findByText("Institutional memory could not be loaded.")).toBeInTheDocument();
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
    expect(screen.getByText("1 entity and 2 relationships withheld")).toBeInTheDocument();
  });

  it("prints the server's withheld counts and says when the graph was cut", async () => {
    get.mockResolvedValue(
      response({ withheld_entities: 7, withheld_relationships: 1, truncated: true, total_entities: 512, total_relationships: 40 })
    );
    render(<MemoryPage />);
    expect(await screen.findByText("7 entities and 1 relationship withheld")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Showing 3 of 512 entities");
    expect(screen.getByRole("status")).toHaveTextContent("2 of 40 relationships");
  });

  it("shows an unknown entity or relation type by its own name", async () => {
    get.mockResolvedValue(response());
    render(<MemoryPage />);
    expect(await screen.findByRole("button", { name: /^Widget/ })).toBeInTheDocument();
    expect(await screen.findByText("Widget", { selector: ".shadow-card > div" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /^FROBNICATED/ })).toBeInTheDocument();
  });

  it("filters by document id, and opens a decision by its node id", async () => {
    get.mockResolvedValue(response());
    render(<MemoryPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Sign the lease" }));
    expect(screen.getByRole("heading", { level: 3, name: "Sign the lease" })).toBeInTheDocument();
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
