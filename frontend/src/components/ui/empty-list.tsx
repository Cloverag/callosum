import { Card } from "@/components/ui/card";

/** A list with nothing in it: says so, and what to do next. */
export function EmptyList({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <Card className="p-6">
      <p className="text-base font-semibold text-foreground">{title}</p>
      {children && <p className="mt-1 max-w-prose text-sm text-muted-foreground">{children}</p>}
    </Card>
  );
}
