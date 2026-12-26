import { MemoFlat } from "@/components/memo";
import { Card } from "@/components/ui/card";

/** A list with nothing in it: says so, and what to do next. */
export function EmptyList({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Card className="flex items-center gap-5 p-6 max-sm:flex-col max-sm:items-start max-sm:gap-3">
      <MemoFlat className="h-12 w-auto shrink-0" />
      <div>
        <p className="text-base font-semibold text-foreground">{title}</p>
        {children && <p className="mt-1 max-w-prose text-sm text-muted-foreground">{children}</p>}
      </div>
    </Card>
  );
}
