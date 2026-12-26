import { SampleNote } from "@/components/ui/sample-note";
import type { GraphQuality, QualityMetric } from "@/lib/insights";

const WORDS: Record<string, { label: string; meaning: string }> = {
  candidate: {
    label: "Has the right name to hand",
    meaning: "The name a question was about was among those it looked at.",
  },
  traversal: {
    label: "Follows the connections",
    meaning: "Starting from the right name, it brought back every connection it should.",
  },
  rbac: {
    label: "Keeps restricted material back",
    meaning: "Somebody who may not read it was refused before the AI saw any of it.",
  },
  grounding: {
    label: "Understands the question’s wording",
    meaning: "It matched the words to the right name, for example “metered billing” to “Pricing Model B”.",
  },
  precision: {
    label: "Says when nothing is on record",
    meaning: "The question was about something not on record, and it said so. This is the known weak point.",
  },
};

function Results({ title, note, metrics }: { title: string; note: string; metrics: QualityMetric[] }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-foreground">{title}</h3>
      <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>
      <dl className="mt-3 space-y-3 text-sm">
        {metrics.map(({ id, value, total }) => (
          <div key={id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4">
            <dt className="font-medium text-foreground">{WORDS[id].label}</dt>
            {/* The count, not a share: "1 of 2" shows how few were tried. */}
            <dd className="font-medium text-foreground">{value} of {total}</dd>
            <dd className="col-span-2 text-xs text-muted-foreground">{WORDS[id].meaning}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/** What repeats exactly is kept apart from what an AI takes part in. One blended score would hide it. */
export function GraphQualityPanel({ quality }: { quality: GraphQuality }) {
  return (
    <section className="p-5 sm:p-6">
      <h2 className="text-sm font-semibold text-foreground">Tested on a sample board</h2>
      <SampleNote className="mt-1" />
      <div className="mt-5 grid gap-x-10 gap-y-6 @2xl:grid-cols-2">
        <Results title="Without AI" note="The same result on every run." metrics={quality.verified} />
        <Results title="With AI" note="Can change from one run to the next." metrics={quality.observed} />
      </div>
      <p className="mt-6 max-w-prose text-xs text-muted-foreground">
        Without the step that matches a question’s wording to a name, it found {quality.ablation.off}% of the
        answers instead of {quality.ablation.on}%. Measured on {quality.run}.
      </p>
    </section>
  );
}
