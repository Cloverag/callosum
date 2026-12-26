import { useEffect, useState } from "react";
import { graphApi, type GraphView } from "@/lib/graph";
import { onSaved } from "@/lib/saved";

/** The approved facts, for a page that shows its proof beside its own records. Undefined until read, null when it cannot be: the page stands without it. Read again after a save, and when a reader asks to try again. */
export function useMemory(): GraphView | null | undefined {
  const [view, setView] = useState<GraphView | null>();
  useEffect(() => {
    let live = true;
    const load = () => void graphApi.get().then((v) => live && setView(v), () => live && setView(null));
    load();
    const stop = onSaved(load);
    return () => {
      live = false;
      stop();
    };
  }, []);
  return view;
}
