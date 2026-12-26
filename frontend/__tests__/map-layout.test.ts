import { unstack } from "@/app/memory/unstack";

it("the map leaves no name on top of another", () => {
  const nodes = Array.from({ length: 40 }, (_, i) => ({ x: (i % 7) * 60, y: Math.floor(i / 7) * 40 }));
  unstack(nodes);
  for (const [i, a] of nodes.entries()) for (const b of nodes.slice(i + 1)) {
    expect(Math.abs(a.x - b.x) >= 200 || Math.abs(a.y - b.y) * 0.55 >= 80).toBe(true);
  }
});
