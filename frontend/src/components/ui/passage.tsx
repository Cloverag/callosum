import { cn } from "@/lib/utils";

/**
 * Words from a source, in the record's own face.
 *
 * `verified` draws the highlighter, and that is a claim: these exact words were found in the
 * source. A quote that failed that check, or was only suggested, is shown without it.
 */
export function Passage({ quote, source, verified, size = "text", drawn = false, className }: {
  quote: string;
  source?: React.ReactNode;
  verified: boolean;
  /** `lead` is for the one passage a page opens with. */
  size?: "text" | "lead";
  /** Draw the mark along the line on load. At most one per page. */
  drawn?: boolean;
  className?: string;
}) {
  return (
    <figure className={className}>
      <blockquote
        className={cn(
          "font-record break-words text-pretty text-foreground",
          size === "lead" ? "text-2xl leading-[1.5] sm:text-[1.75rem]" : "text-[1.0625rem] leading-[1.65]",
        )}
      >
        “<span className={cn(verified && "mark-found", verified && drawn && "mark-drawn")}>{quote}</span>”
      </blockquote>
      {source && <figcaption className="mt-2 text-xs text-muted-foreground">{source}</figcaption>}
    </figure>
  );
}
