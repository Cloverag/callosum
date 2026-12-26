/** The order of the page, as links. None is ever marked done: nothing in the record says when an agenda is finished. */
export const STAGES = [
  { id: "unfinished", label: "Unfinished business" },
  { id: "agenda", label: "Agenda" },
  { id: "board-pack", label: "Board pack" },
] as const;

export function Stages() {
  return (
    <nav aria-label="Preparation stages" className="mt-5">
      <ol className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        {STAGES.map((stage, i) => (
          <li key={stage.id}>
            <span className="text-muted-foreground">{i + 1}</span>{" "}
            <a
              href={`#${stage.id}`}
              className="inline-block rounded py-0.5 text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              {stage.label}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}
