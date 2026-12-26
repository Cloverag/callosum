import { cn } from "@/lib/utils";

/** What a person wrote down as the record, line breaks kept. In the plain face: the record's own face is for words out of a source, and nothing else. */
export function RecordText({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      className={cn("max-w-[38rem] text-base leading-relaxed break-words whitespace-pre-line text-pretty text-foreground", className)}
      {...props}
    />
  );
}
