import { cn } from "@/lib/utils";
import { isMeasured, type FieldState } from "@/lib/field-state";

/** Never "0", which is a result, or "N/A", which is filler. */
export const NOT_MEASURED = "—";

/**
 * A value, or why there is none. `format` only ever sees a measured value, so nothing uncounted
 * can print as a number, and the reason goes with the mark for a mouse and a screen reader both.
 */
export function FieldValue<T>({
  state,
  format,
  className,
}: {
  state: FieldState<T>;
  format?: (value: T) => string;
  className?: string;
}) {
  if (isMeasured(state)) {
    return <span className={cn("tabular-nums", className)}>{format ? format(state.value) : String(state.value)}</span>;
  }

  if (state.status === "withheld") {
    return (
      <span
        className={cn("tabular-nums text-muted-foreground", className)}
        title={`${state.count} withheld at your clearance. The answer may be incomplete.`}
        aria-label={`${state.count} withheld at your clearance. The answer may be incomplete.`}
      >
        {state.count} withheld
      </span>
    );
  }

  return (
    <span
      className={cn(
        "cursor-help text-subtle-foreground underline decoration-dotted decoration-border-strong underline-offset-4",
        className,
      )}
      title={`Not measured — ${state.reason}`}
      aria-label={`Not measured — ${state.reason}`}
    >
      {NOT_MEASURED}
    </span>
  );
}
