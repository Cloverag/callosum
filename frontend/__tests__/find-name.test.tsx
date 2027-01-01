import { fireEvent, render, screen, within } from "@testing-library/react";
import { FindName } from "../src/app/memory/find-name";
import { findable, findNames } from "../src/lib/find-name";
import type { GraphNodeData, GraphView } from "../src/lib/graph";

const node = (label: string, degree = 1, also?: string[]): GraphNodeData => ({ id: label, label, type: "Person", documentId: "d", document: "Minutes", degree, also });
const nodes = [
  node("Marcus Chen", 4), node("Marc Dubois", 2), node("Maria Costa", 9), node("Zoë Ångström"), node("Robert Hale", 3, ["Bob Hale"]),
  node("Pricing Model B", 8), node("Reject Pricing Model B", 5), node("Pricing committee"), node("Model audit"), node("B2B pricing"), node("Cat"), node("Car"),
];
const find = (query: string, most?: number) => findNames(findable(nodes), query, most).map((n) => n.label);

describe("finding a name", () => {
  it.each([
    ["marcus", "Marcus Chen"],
    ["mar cos", "Maria Costa"],
    ["chen marcus", "Marcus Chen"],
    ["zoe ang", "Zoë Ångström"],
    ["bob", "Robert Hale"],
    ["pricing model b", "Pricing Model B"],
    // Misspelt: a letter swapped, missing, added, wrong; and while it is still being typed.
    ["marucs", "Marcus Chen"],
    ["pricng", "Pricing Model B"],
    ["comittee", "Pricing committee"],
    ["comm1ttee", "Pricing committee"],
    ["comitt", "Pricing committee"],
  ])("%s finds %s first", (query, first) => expect(find(query)[0]).toBe(first));

  it("needs every word, and does not guess at short ones", () => {
    expect(find("marcus costa")).toEqual([]);
    expect(find("cat")).toEqual(["Cat"]);
    expect(find("xylophone")).toEqual([]);
    expect(find("  - ")).toEqual([]);
  });

  it("gives five at most", () => expect(nodes.filter((n) => /m/i.test(n.label)).length > 5 && find("m").length).toBe(5));

  it("is quick in the largest map there is", () => {
    const many = findable(Array.from({ length: 300 }, (_, i) => node(`Board decision number ${i} about the pricing committee and its budget`)));
    const started = performance.now();
    for (let i = 0; i < 20; i++) findNames(many, "pricng comittee bugdet");
    // About 1 ms each on a laptop. The limit is far above that, so a busy machine does not fail it.
    expect((performance.now() - started) / 20).toBeLessThan(50);
  });
});

describe("the search field", () => {
  const view = { nodes, truncated: false } as unknown as GraphView;
  const field = () => screen.getByRole("combobox", { name: "Find a name on the map" });

  it("offers what it finds, and takes the map there by keyboard or by click", () => {
    const onFind = jest.fn();
    render(<FindName view={view} onFind={onFind} />);
    fireEvent.change(field(), { target: { value: "pricing" } });
    expect(field()).toHaveAttribute("aria-expanded", "true");
    const offered = within(screen.getByRole("listbox")).getAllByRole("option");
    expect(offered).toHaveLength(4);
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(offered[1]).toHaveAttribute("aria-selected", "true");
    expect(field()).toHaveAttribute("aria-activedescendant", offered[1].id);
    const second = find("pricing")[1];
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onFind).toHaveBeenLastCalledWith(second);
    expect(field()).toHaveValue("");

    fireEvent.change(field(), { target: { value: "bob" } });
    fireEvent.click(screen.getByText("Robert Hale"));
    expect(onFind).toHaveBeenLastCalledWith("Robert Hale");
  });

  it("closes on Escape, and says when nothing is like it", () => {
    render(<FindName view={{ ...view, truncated: true }} onFind={() => {}} />);
    fireEvent.change(field(), { target: { value: "marcus" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(field()).toHaveValue("marcus");
    fireEvent.change(field(), { target: { value: "xylophone" } });
    expect(screen.getByRole("status")).toHaveTextContent("No name like “xylophone” among the 12 drawn here.");
  });
});
