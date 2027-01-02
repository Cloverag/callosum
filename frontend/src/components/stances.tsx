import { Badge, type BadgeTone } from "@/components/ui/badge";
import { DocumentLink } from "@/components/ui/document-link";
import { Monogram } from "@/components/ui/monogram";
import { Passage } from "@/components/ui/passage";
import { calledOn, stanceLabel, stanceCount, type Decision, type Stance } from "@/lib/decisions";
import { alsoSaid, proofsOf, saidBy, type GraphView } from "@/lib/graph";

const STANCE_TONE: Record<Stance, BadgeTone> = { SUPPORTED: "success", APPROVED: "success", OPPOSED: "danger", REQUESTED: "warning" };

/** "2 for, 1 against". Each person's own position is listed under it. */
function whereTheyStood(d: Decision): string {
  if (d.stances.length === 0) return stanceCount(d);
  const count = (...of: Stance[]) => d.stances.filter((s) => of.includes(s.stance)).length;
  return "On record: " + [
    [count("SUPPORTED", "APPROVED"), "for"],
    [count("OPPOSED"), "against"],
    [count("REQUESTED"), "asked for changes"],
    [d.withheld_stances, "more above your clearance"],
  ].filter(([n]) => n).map((part) => part.join(" ")).join(", ");
}

/** Who stood where on a decision, in their own words. Side by side where there is room. */
export function Stances({ decision, memory }: { decision: Decision; /** A stance the approved facts prove wears the highlighter. */ memory: GraphView | null }) {
  const proofs = proofsOf(memory, decision.title);
  const more = alsoSaid(memory, decision).length;
  return (
    <div className="@container mt-4">
      <h3 className="text-sm font-semibold text-foreground">{whereTheyStood(decision)}{more > 0 && <span className="font-normal text-muted-foreground">, and {more} more in the transcript</span>}</h3>
      {decision.stances.length > 0 && (
        <ul className="mt-3 grid gap-x-8 gap-y-5 @lg:grid-cols-2 @4xl:grid-cols-3">
          {decision.stances.map((s) => {
            // What the record left out, the approved facts may hold: the same person, the same position, their words.
            const { words, proof } = saidBy(proofs, s);
            // The name as it was minuted, even where the directory now spells it another way.
            const who = (
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="font-medium text-foreground">{calledOn(s)}</span>
                <Badge tone={STANCE_TONE[s.stance]}>{stanceLabel(s.stance, decision.title)}</Badge>
                {proof && <DocumentLink id={proof.documentId} at={proof.id} of={s.person_name}>See the source</DocumentLink>}
              </span>
            );
            return (
              <li key={s.id} className="flex gap-3">
                <Monogram name={s.person_name} />
                {words
                  ? <Passage verified={proof !== undefined} quote={words} source={who} className="min-w-0" />
                  : <p className="self-center text-xs">{who}</p>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
