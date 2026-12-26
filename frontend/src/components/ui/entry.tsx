import { cn } from "@/lib/utils";

/**
 * One record on a sheet: a margin to search by (date, status, person) and the record beside it.
 * The margin sits above the record where there is no room for a column.
 */
export function Entry({ margin, children, className, ...props }: { margin: React.ReactNode } & React.ComponentProps<"div">) {
  return (
    <div className={cn("@container px-5 py-5 sm:px-6", className)} {...props}>
      <div className="grid gap-x-6 gap-y-2 @xl:grid-cols-[8.5rem_minmax(0,1fr)]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground @xl:flex-col @xl:items-start @xl:pt-1">
          {margin}
        </div>
        <div className="min-w-0">{children}</div>
      </div>
    </div>
  );
}
