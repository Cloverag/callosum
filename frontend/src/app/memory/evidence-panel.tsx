import { nodeTypeLabel, type GraphView } from "@/lib/graph";
import { Proof } from "./proof";

/** Every connection of the chosen name, each with the words it came from. */
export function EvidencePanel({ view, selected }: { view: GraphView; selected: string | null }) {
  const node = view.nodes.find((n) => n.id === selected);
  const edges = node ? view.edges.filter((e) => e.source === node.id || e.target === node.id) : [];

  return (
    <div className="p-5 sm:p-6">
      <h2 className="text-sm font-semibold text-foreground">The words behind it</h2>
      <div aria-live="polite">
        {node ? (
          <>
            <h3 className="mt-3 text-lg font-semibold break-words text-foreground">{node.label}</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {nodeTypeLabel(node.type)}, {edges.length} connection{edges.length === 1 ? "" : "s"}
            </p>
          </>
        ) : (
          <div className="mt-3 space-y-3 text-sm text-muted-foreground">
            <p>Choose a name to read what the board said about it, word for word.</p>
            <p>Drag to move around. The square button shows the whole graph.</p>
            <p>
              Without a mouse: Tab to an entity and press Enter. Lines cannot be reached that way;
              this panel is the keyboard path to their words.
            </p>
          </div>
        )}
      </div>
      {edges.length > 0 && (
        <>
          <ul className="mt-5 space-y-6">
            {edges.map((e) => <li key={e.id}><Proof edge={e} /></li>)}
          </ul>
          <p className="mt-6 text-xs text-muted-foreground">Marked words were found, letter for letter, in the source.</p>
        </>
      )}
    </div>
  );
}
