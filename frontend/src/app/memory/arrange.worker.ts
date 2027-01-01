import type { GraphEdgeData, GraphNodeData } from "@/lib/graph";
import { arrange } from "./arrange";

// Off the page's own thread: arranging in one go froze it.
addEventListener("message", (e: MessageEvent<{ nodes: GraphNodeData[]; edges: GraphEdgeData[] }>) => {
  postMessage(arrange(e.data.nodes, e.data.edges));
});
