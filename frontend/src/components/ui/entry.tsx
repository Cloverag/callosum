import { cn } from "@/lib/utils";

/**
 * One record on a sheet: a margin to search by (date, status, person) and the record beside it.
 * The margin sits above the record where there is no room for a column. `aside` is what belongs to the
 * record but is read apart from it (who stood where, who owes it): beside it on a wide page, under it elsewhere.
 */
export function Entry({ margin, aside, actions, children, className, ...props }: { margin: React.ReactNode; aside?: React.ReactNode; /** What can be done with it. Last, once it has been read. */ actions?: React.ReactNode } & React.ComponentProps<"div">) {
  return (
    <div className={cn("@container px-5 py-5 sm:px-6", className)} {...props}>
      <div className={cn("grid gap-x-6 gap-y-2 @xl:grid-cols-[8.5rem_minmax(0,1fr)]", aside && "@4xl:grid-cols-[8.5rem_minmax(0,1fr)_minmax(0,20rem)] @4xl:grid-rows-[auto_1fr]")}>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground @xl:flex-col @xl:items-start @xl:pt-1 [&>*]:max-w-full">
          {margin}
        </div>
        <div className="min-w-0">{children}</div>
        {aside && <div className="mt-3 min-w-0 @xl:col-start-2 @4xl:col-start-3 @4xl:row-span-2 @4xl:row-start-1 @4xl:mt-0 @4xl:ml-4 @4xl:border-l @4xl:border-border @4xl:pl-8">{aside}</div>}
        {actions && <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 self-start sm:gap-x-5 [&>[data-variant=ghost]]:-ml-2 sm:[&>[data-variant=ghost]]:-ml-3 @xl:col-start-2 @4xl:row-start-2">{actions}</div>}
      </div>
    </div>
  );
}
