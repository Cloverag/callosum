import type { MemoryHealth as MemoryHealthData } from "@/lib/insights";

/** What is on record and what is not yet, counted. `undefined`: not this reader's to see. `null`: not counted. */
export function MemoryHealth({ memory, waiting, leftOut }: {
  memory: MemoryHealthData;
  waiting: number | null | undefined;
  leftOut: number | null;
}) {
  // Counted from the part of a large graph that was read, so there are at least these.
  const atLeast = memory.partial ? "at least " : "";
  const rows: [string, string | number | null | undefined][] = [
    ["Connections that keep their exact words", memory.verifiedPct === null ? null : `${memory.verifiedPct}%`],
    ["Facts waiting for approval", waiting],
    ["Left out for lack of proof", leftOut],
    ["Documents", `${atLeast}${memory.documents}`],
    ["Names", memory.entities],
    ["Connections", memory.edges],
    ["Kinds of connection", `${atLeast}${memory.relationTypes}`],
  ];

  return (
    <section className="p-5 sm:p-6">
      <h2 className="text-sm font-semibold text-foreground">On record</h2>
      <dl className="mt-3 grid gap-x-10 text-sm @xl:grid-cols-2">
        {rows.filter(([, value]) => value !== undefined).map(([label, value]) => (
          <div key={label} className="flex items-baseline justify-between gap-4 py-1.5">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="font-medium text-foreground tabular-nums">
              {value === null ? <span title="Not counted: there are none yet, or the list could not be read">—</span> : value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
