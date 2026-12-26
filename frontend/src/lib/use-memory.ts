import { useEffect, useState } from "react";
import { graphApi, type GraphView } from "@/lib/graph";

/** The approved facts, for a page that shows its proof beside its own records. Null until read, and when it cannot be: the page stands without it. */
export function useMemory(): GraphView | null {
  const [view, setView] = useState<GraphView | null>(null);
  useEffect(() => {
    let live = true;
    graphApi.get().then((v) => live && setView(v), () => {});
    return () => {
      live = false;
    };
  }, []);
  return view;
}
