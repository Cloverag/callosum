import { RecordLink } from "@/components/ui/record-link";
import { cn } from "@/lib/utils";

/** The name of a source, which opens it: at the words themselves, when `at` names the approved connection they prove. */
export function DocumentLink({ id, at, of, children }: { id: string; at?: string; /** Whose words, where the link says only "See the source". */ of?: string; children: React.ReactNode }) {
  return (
    <RecordLink
      href={`/documents/${encodeURIComponent(id)}${at ? `#${encodeURIComponent(at)}` : ""}`}
      data-alone={children === "See the source" || undefined}
      aria-label={of && `${children}: ${of}`}
      className={cn(children === "See the source" && "whitespace-nowrap", "py-1 wrap-anywhere max-sm:inline-block max-sm:-my-2 max-sm:py-3 text-accent-emphasis underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus")}
    >
      {children}
    </RecordLink>
  );
}
