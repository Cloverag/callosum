"use client";

import Link from "next/link";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Entry } from "@/components/ui/entry";
import { Monogram } from "@/components/ui/monogram";
import { RecordText } from "@/components/ui/record-text";
import { cn, formatDate } from "@/lib/utils";
import {
  RESOLUTION_STATUS_LABEL,
  RESOLUTION_STATUS_TONE,
  VOTE_LABEL,
  VOTE_ORDER,
  outcomeDivergesFromTally,
  supersededBy,
  type Resolution,
  type Vote,
} from "@/lib/resolutions";
import { DECISION_NOTE } from "@/lib/commitments";
import type { Decision } from "@/lib/decisions";
import { DocumentLink } from "@/components/ui/document-link";
import { saidOtherwise, type GraphView } from "@/lib/graph";
import { nameOf, type BoardMember } from "@/lib/board-members";

const VOTE_TONE: Record<Vote, BadgeTone> = { for: "success", against: "danger", abstain: "neutral", recused: "neutral" };

/**
 * One resolution: its text, and who voted which way.
 *
 * The votes are never shown as the outcome; a person records that, and it may differ. Nothing
 * here says "signed": `signing_state` holds one placeholder value.
 */
export function ResolutionCard({
  resolution,
  all,
  members,
  decision,
  memory,
  actions = [],
}: {
  resolution: Resolution;
  all: Resolution[];
  /** `null` until the directory has loaded, or if it could not be. */
  members: BoardMember[] | null;
  /** The decision it carries out, where the reader may see it. */
  decision?: Pick<Decision, "id" | "title" | "status">;
  /** The approved facts, where they could be read. */
  memory?: GraphView | null;
  /** What this reader may do with it now, most likely first. */
  actions?: { label: string; onClick: () => void }[];
}) {
  const replacement = supersededBy(resolution, all);
  const votes = VOTE_ORDER
    .map((vote) => ({ vote, cast: resolution.votes.filter((v) => v.vote === vote) }))
    .filter(({ cast }) => cast.length > 0);

  return (
    <Entry
      margin={
        <>
          <span>
            {resolution.adopted_at ? `Adopted ${formatDate(resolution.adopted_at)}` : `Drafted ${formatDate(resolution.created_at)}`}
          </span>
          <Badge tone={RESOLUTION_STATUS_TONE[resolution.status]}>{RESOLUTION_STATUS_LABEL[resolution.status]}</Badge>
          <span>Version {resolution.version_no}</span>
        </>
      }
      aside={
        <div className="text-sm">
          <h3 className="font-semibold text-foreground">Votes{votes.length > 0 && `: ${votes.map(({ vote, cast }) => `${cast.length} ${VOTE_LABEL[vote].toLowerCase()}`).join(", ")}`}</h3>
          {votes.length === 0 ? (
            <p className="mt-1 text-muted-foreground">None recorded.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {votes.flatMap(({ vote, cast }) => cast.map((v) => {
                // A name the reader cannot see is said to be missing, never made up.
                const name = nameOf(v.board_member_id, members ?? []);
                const other = name && decision && saidOtherwise(memory, decision.title, name, vote);
                return (
                  <li key={v.board_member_id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {name && <Monogram name={name} />}
                    <span className="min-w-0 flex-1 break-words text-foreground">{name ?? (members ? "Director not in the visible directory" : "Director name not loaded")}</span>
                    <Badge tone={VOTE_TONE[vote]} className="ml-auto">{VOTE_LABEL[vote]}</Badge>
                    {other && <p className="w-full pl-11 text-xs text-warning-emphasis">Their words were {other.side === "for" ? "in favour" : "against"}. <DocumentLink id={other.edge.documentId} at={other.edge.id} of={name}>See the source</DocumentLink></p>}
                  </li>
                );
              }))}
            </ul>
          )}
        </div>
      }
      actions={actions.length > 0 && actions.map(({ label, onClick }, i) => (
        <Button key={label} size="sm" variant={i === 0 ? "secondary" : "ghost"} onClick={onClick} aria-label={`${label}: ${resolution.title}`}>{label}</Button>
      ))}
    >
      <h2
        className={cn(
          "text-lg leading-snug font-semibold break-words text-foreground",
          resolution.status === "superseded" && "text-muted-foreground",
        )}
      >
        {resolution.title}
      </h2>
      {replacement && (
        <a
          href={`#${replacement.id}`}
          className="inline-block py-0.5 text-sm font-medium text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {resolution.status === "superseded" ? "Amended by" : "Amendment proposed:"} version {replacement.version_no}
        </a>
      )}
      {decision && (
        <p className="mt-0.5 text-sm text-muted-foreground">
          Carries out{" "}
          <Link href={`/decisions/${decision.id}`} className="break-words max-sm:inline-block max-sm:py-3 text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">{decision.title}</Link>
        </p>
      )}
      {decision && DECISION_NOTE[decision.status] && resolution.status === "adopted" && (
        <p className="mt-1 text-sm text-warning-emphasis">This text is adopted. {DECISION_NOTE[decision.status]}.</p>
      )}
      <RecordText className="mt-2">{resolution.body}</RecordText>

      {outcomeDivergesFromTally(resolution) && (
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          The outcome is what the board recorded. It differs from a simple majority of these votes, and
          your board’s quorum and majority rules are not kept here.
        </p>
      )}
    </Entry>
  );
}
