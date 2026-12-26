import { useEffect, useState } from "react";
import { graphApi, type GraphView } from "@/lib/graph";

/** The approved facts, for a page that shows its proof beside its own records. Undefined until read, null when it cannot be: the page stands without it. */
export function useMemory(): GraphView | null | undefined {
  const [view, setView] = useState<GraphView | null>();
  useEffect(() => {
    let live = true;
    graphApi.get().then((v) => live && setView(v), () => live && setView(null));
    return () => {
      live = false;
    };
  }, []);
  return view;
}
