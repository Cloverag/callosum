"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Entry } from "@/components/ui/entry";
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
} from "@/lib/resolutions";
import { nameOf, type BoardMember } from "@/lib/board-members";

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
  actions = [],
}: {
  resolution: Resolution;
  all: Resolution[];
  /** `null` until the directory has loaded, or if it could not be. */
  members: BoardMember[] | null;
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
    >
      <h2
        className={cn(
          "text-base font-semibold break-words text-foreground",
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
      <RecordText className="mt-2">{resolution.body}</RecordText>

      {votes.length === 0 ? (
        <p className="mt-4 text-sm text-muted-foreground">No votes recorded.</p>
      ) : (
        <dl className="mt-4 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          {votes.map(({ vote, cast }) => (
            <div key={vote} className="contents">
              <dt className="font-medium text-foreground">{cast.length} {VOTE_LABEL[vote].toLowerCase()}</dt>
              {/* A name the reader cannot see is said to be missing, never made up. */}
              <dd className="break-words text-muted-foreground">
                {cast.map((v) => nameOf(v.board_member_id, members ?? []) ?? (members ? "Director not in the visible directory" : "Director name not loaded")).join(", ")}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {outcomeDivergesFromTally(resolution) && (
        <p className="mt-3 max-w-prose text-sm text-muted-foreground">
          The outcome is what the board recorded. It differs from a simple majority of these votes, and
          your board’s quorum and majority rules are not kept here.
        </p>
      )}

      {actions.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-2">
          {actions.map(({ label, onClick }, i) => (
            <Button key={label} size="sm" variant={i === 0 ? "secondary" : "ghost"} onClick={onClick}>
              {label}
            </Button>
          ))}
        </div>
      )}
    </Entry>
  );
}
