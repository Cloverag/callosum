import { cn } from "@/lib/utils";

/** What a person wrote as the record, line breaks kept, about 65 characters wide. */
export function RecordText({ className, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      className={cn("max-w-[34rem] font-record text-[1.0625rem] leading-[1.65] break-words whitespace-pre-line text-pretty text-foreground", className)}
      {...props}
    />
  );
}
